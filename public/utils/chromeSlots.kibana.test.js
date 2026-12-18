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

/**
 * Checks chromeSlots.js against Kibana's real chrome service, not against a fake slot.
 *
 * The menus go into the projectPicker and userMenu slots, and only if those are empty: we read
 * the slot's get$() once, synchronously, which plugins receive at runtime but which is not part of
 * the public ChromeControls type. If a Kibana version removes a slot or get$(), or makes get$()
 * asynchronous, this test fails on that bump, before the browser shows the difference.
 * The setup follows Kibana's own chrome_service.test.tsx.
 */

import React from 'react';
import { ChromeService } from '@kbn/core-chrome-browser-internal';
import { coreContextMock } from '@kbn/core-base-browser-mocks';
import { analyticsServiceMock } from '@kbn/core-analytics-browser-mocks';
import { applicationServiceMock } from '@kbn/core-application-browser-mocks';
import { customBrandingServiceMock } from '@kbn/core-custom-branding-browser-mocks';
import { docLinksServiceMock } from '@kbn/core-doc-links-browser-mocks';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { i18nServiceMock } from '@kbn/core-i18n-browser-mocks';
import { injectedMetadataServiceMock } from '@kbn/core-injected-metadata-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { themeServiceMock } from '@kbn/core-theme-browser-mocks';
import { uiSettingsServiceMock } from '@kbn/core-ui-settings-browser-mocks';
import { userProfileServiceMock } from '@kbn/core-user-profile-browser-mocks';
import { MenuErrorBoundary, setTenantsMenu, setUserMenu } from './chromeSlots';

async function startChrome() {
  const notifications = notificationServiceMock.createStartContract();
  const injectedMetadata = injectedMetadataServiceMock.createStartContract();
  injectedMetadata.getCspConfig.mockReturnValue({ warnLegacyBrowsers: false });

  const service = new ChromeService({
    browserSupportsCsp: true,
    kibanaVersion: 'version',
    coreContext: coreContextMock.create(),
  });
  service.setup({ analytics: analyticsServiceMock.createAnalyticsServiceSetup() });

  return service.start({
    i18n: i18nServiceMock.createStartContract(),
    theme: themeServiceMock.createStartContract(),
    userProfile: userProfileServiceMock.createStart(),
    application: applicationServiceMock.createInternalStartContract(),
    docLinks: docLinksServiceMock.createStartContract(),
    http: httpServiceMock.createStartContract(),
    injectedMetadata,
    getNotifications: () => Promise.resolve(notifications),
    uiSettings: uiSettingsServiceMock.createStartContract(),
    customBranding: customBrandingServiceMock.createStartContract(),
  });
}

function current(slot) {
  let value;
  slot.get$().subscribe((v) => (value = v)).unsubscribe();
  return value;
}

describe('chromeSlots against Kibana chrome', () => {
  let chrome;

  beforeEach(async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    chrome = await startChrome();
  });
  afterEach(() => jest.restoreAllMocks());

  test('the slots the menus use exist, and get$ emits their content synchronously', () => {
    for (const name of ['projectPicker', 'userMenu']) {
      const slot = chrome.controls[name];
      expect(typeof slot?.set).toBe('function');
      expect(typeof slot?.get$).toBe('function');

      let emitted = false;
      slot.get$().subscribe(() => (emitted = true)).unsubscribe();
      expect(emitted).toBe(true);
    }
  });

  test('both menus go into their empty slots and leave the space picker alone', () => {
    const spaces = <div>spaces</div>;
    chrome.controls.contextSwitcher.set(spaces);
    const tenants = <div>tenants</div>;
    const menu = <div>menu</div>;

    expect(setTenantsMenu(chrome, tenants)).toBe(true);
    expect(setUserMenu(chrome, menu)).toBe(true);

    expect(current(chrome.controls.projectPicker).type).toBe(MenuErrorBoundary);
    expect(current(chrome.controls.projectPicker).props.children).toBe(tenants);
    expect(current(chrome.controls.userMenu).props.children).toBe(menu);
    expect(current(chrome.controls.contextSwitcher)).toBe(spaces);
    expect(console.warn).not.toHaveBeenCalled();
  });

  test('an occupied slot is left alone, and a later set() by another plugin wins', () => {
    const elastic = <div>security</div>;
    chrome.controls.userMenu.set(elastic);

    expect(setUserMenu(chrome, <div>menu</div>)).toBe(false);
    expect(current(chrome.controls.userMenu)).toBe(elastic);

    setTenantsMenu(chrome, <div>tenants</div>);
    const cps = <div>project picker</div>;
    chrome.controls.projectPicker.set(cps);
    expect(current(chrome.controls.projectPicker)).toBe(cps);
  });
});
