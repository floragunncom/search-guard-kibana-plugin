/** @jest-environment jsdom */
/*
 *    Copyright 2026 floragunn GmbH
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { BehaviorSubject, throwError } from 'rxjs';
import { distinctUntilChanged } from 'rxjs/operators';
import { MenuErrorBoundary, setChromeControlIfEmpty, setTenantsMenu, setUserMenu } from './chromeSlots';
import { MultiTenancy } from '../applications/multitenancy/MultiTenancy';

// Same behaviour as Kibana 9.6's chrome slot state (browser-internal/src/state/state_helpers.ts).
function createSlot(initialValue = null) {
  const subject$ = new BehaviorSubject(initialValue);
  return {
    get$: jest.fn(() => subject$.pipe(distinctUntilChanged())),
    set: jest.fn((value) => subject$.next(value)),
    value: () => subject$.getValue(),
    observed: () => subject$.observed,
  };
}

function Boom() {
  throw new Error('boom');
}

describe('chromeSlots', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  describe('setChromeControlIfEmpty', () => {
    test('sets an empty slot, wrapped in our error boundary, and stops reading the slot', () => {
      const projectPicker = createSlot();
      const tenants = <div>tenants</div>;

      expect(setTenantsMenu({ controls: { projectPicker } }, tenants)).toBe(true);

      expect(projectPicker.set).toHaveBeenCalledTimes(1);
      expect(projectPicker.value().type).toBe(MenuErrorBoundary);
      expect(projectPicker.value().props.children).toBe(tenants);
      expect(projectPicker.observed()).toBe(false);
      expect(console.warn).not.toHaveBeenCalled();
    });

    test('treats undefined as empty', () => {
      const userMenu = createSlot(undefined);

      expect(setUserMenu({ controls: { userMenu } }, <div>menu</div>)).toBe(true);
      expect(userMenu.set).toHaveBeenCalledTimes(1);
    });

    test('leaves an occupied slot alone and says why', () => {
      const elastic = <div>elastic</div>;
      const userMenu = createSlot(elastic);

      expect(setUserMenu({ controls: { userMenu } }, <div>menu</div>)).toBe(false);

      expect(userMenu.set).not.toHaveBeenCalled();
      expect(userMenu.value()).toBe(elastic);
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/userMenu is already used.*user menu is not shown/));
    });

    test('lets a later set() by another plugin win, without taking the slot back', () => {
      const projectPicker = createSlot();
      setTenantsMenu({ controls: { projectPicker } }, <div>tenants</div>);

      const cps = <div>project picker</div>;
      projectPicker.set(cps);

      expect(projectPicker.value()).toBe(cps);
      expect(projectPicker.set).toHaveBeenCalledTimes(2);
    });

    test('sets the slot when get$ is missing, with a warning', () => {
      const userMenu = { set: jest.fn() };

      expect(setUserMenu({ controls: { userMenu } }, <div>menu</div>)).toBe(true);

      expect(userMenu.set).toHaveBeenCalledTimes(1);
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/get\$ is missing.*setting the user menu anyway/));
    });

    test('sets the slot when get$ throws, with a warning', () => {
      const userMenu = {
        set: jest.fn(),
        get$: () => {
          throw new Error('gone');
        },
      };

      expect(setUserMenu({ controls: { userMenu } }, <div>menu</div>)).toBe(true);

      expect(userMenu.set).toHaveBeenCalledTimes(1);
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/get\$ failed \(gone\)/));
    });

    test('sets the slot when get$ emits an error, with a warning and without an unhandled error', () => {
      const userMenu = { set: jest.fn(), get$: () => throwError(() => new Error('broken slot')) };

      expect(setUserMenu({ controls: { userMenu } }, <div>menu</div>)).toBe(true);

      expect(userMenu.set).toHaveBeenCalledTimes(1);
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/get\$ failed \(broken slot\)/));
    });

    test('sets the slot when get$ does not emit synchronously, with a warning, and unsubscribes', () => {
      let subscribed = false;
      const userMenu = {
        set: jest.fn(),
        get$: () => ({
          subscribe: () => {
            subscribed = true;
            return { unsubscribe: () => (subscribed = false) };
          },
        }),
      };

      expect(setUserMenu({ controls: { userMenu } }, <div>menu</div>)).toBe(true);

      expect(userMenu.set).toHaveBeenCalledTimes(1);
      expect(subscribed).toBe(false);
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/did not emit synchronously/));
    });

    test('does nothing when the slot does not exist', () => {
      expect(setChromeControlIfEmpty({ controls: {} }, 'projectPicker', <div />, 'tenants menu')).toBe(false);
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/does not exist; the tenants menu is not shown/));
    });

    test('never touches the space picker slot', () => {
      const spaces = <div>spaces</div>;
      const contextSwitcher = createSlot(spaces);
      const projectPicker = createSlot();
      const userMenu = createSlot();
      const chrome = { controls: { contextSwitcher, projectPicker, userMenu } };

      setTenantsMenu(chrome, <div>tenants</div>);
      setUserMenu(chrome, <div>menu</div>);

      expect(contextSwitcher.get$).not.toHaveBeenCalled();
      expect(contextSwitcher.set).not.toHaveBeenCalled();
      expect(contextSwitcher.value()).toBe(spaces);
    });
  });

  describe('MenuErrorBoundary', () => {
    test('hides a menu that crashes and keeps the other one', () => {
      render(
        <>
          <MenuErrorBoundary name="tenants menu">
            <Boom />
          </MenuErrorBoundary>
          <MenuErrorBoundary name="user menu">
            <div>user menu</div>
          </MenuErrorBoundary>
        </>
      );

      expect(screen.getByText('user menu')).toBeTruthy();
      expect(screen.queryByText('boom')).toBeNull();
      expect(console.error).toHaveBeenCalledWith(
        expect.stringMatching(/tenants menu failed to render/),
        expect.any(Error)
      );
    });
  });

  describe('MultiTenancy', () => {
    test('does not register the tenants menu when multitenancy is disabled', () => {
      const projectPicker = createSlot();
      const core = { chrome: { controls: { projectPicker } } };
      const configService = { get: jest.fn((key) => (key === 'searchguard.multitenancy.enabled' ? false : undefined)) };

      new MultiTenancy().start({ core, httpClient: {}, configService });

      expect(projectPicker.get$).not.toHaveBeenCalled();
      expect(projectPicker.set).not.toHaveBeenCalled();
    });
  });
});
