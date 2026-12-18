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
 * Header controls since Kibana 9.6.
 *
 * Kibana 9.6 removed chrome.navControls.registerLeft/registerRight. The header now has named slots
 * (core.chrome.controls.<slot>.set(ReactNode)), each holding one node: the last set() wins.
 * - projectPicker: our tenant menu. The slot sits right after the space picker (contextSwitcher,
 *   which belongs to Spaces and which we never touch).
 * - userMenu: our user menu, with the Search Guard logout.
 *
 * Principle: Search Guard registers its own menus only in free header slots and never interferes
 * with Elastic's controls. We do not overwrite, wrap, re-render or reclaim what another plugin put
 * into a slot, and we do not import anything from those plugins (Spaces, cross-project search,
 * Security). This follows a conservative reading of the Elastic License 2.0: our code only adds
 * Search Guard's own UI through Kibana core's extension points.
 *
 * So a slot that we know is filled is left alone, and that menu is not shown; a warning says
 * which slot and why. A plugin that sets the slot after us wins; we do not take it back. There is
 * deliberately no other placement as a fallback. We cannot rely on the order: our menus are set
 * after an asynchronous config fetch, and Elastic's licence observable can replay a cached licence
 * synchronously, so Elastic's controls may be set before or after ours.
 *
 * To see whether a slot is filled we read the slot's get$() once. get$() is internal: plugins get
 * it at runtime, but the public ChromeControls type only declares set(). We use it only for this
 * check. If it is missing, throws, emits an error or does not emit synchronously, we cannot tell
 * whether the slot is filled and call set() anyway (fail open): under Search Guard both slots are
 * expected to be empty, and losing the user menu would mean losing the logout. So the guarantee
 * is: we never overwrite content we know exists. chromeSlots.kibana.test.js checks get$() against
 * Kibana's real chrome service, so a Kibana version that changes it fails that test at the bump.
 *
 * Assumptions to check at every Kibana version bump (the kibana-version-bump skill has hotspots):
 * - projectPicker stays unused on self-managed Kibana. In 9.6 only cross-project search sets it,
 *   and only on serverless (its setting cps.cpsEnabled does not exist elsewhere). Search Guard
 *   does not run on serverless, so we do not check for it.
 * - userMenu stays unused while Elastic's security is off, as under Search Guard (the security
 *   plugin sets it only when its licence features report showLinks).
 * - get$() stays available and emits the current value synchronously.
 * - Both slots are rendered in the classic header and in the solution (project) header.
 */

import React from 'react';

/**
 * Keeps a crash in one of our menus inside that menu: it renders nothing instead, and the page
 * and the other menu stay. Kibana's header has no error boundary of its own, and we do not report
 * our errors through Kibana's analytics error boundary.
 */
export class MenuErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error(`[searchguard] The ${this.props.name} failed to render and is hidden:`, error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const NOT_READ = Symbol('not read');

/**
 * Reads the slot's current content once, synchronously. Returns NOT_READ, with the reason, if that
 * is not possible. Errors can come two ways: thrown by get$() or subscribe(), or emitted through
 * the observable's error channel, which try/catch does not see.
 */
function readSlotOnce(slot) {
  if (typeof slot?.get$ !== 'function') return { value: NOT_READ, reason: 'get$ is missing' };
  let value = NOT_READ;
  let emittedError;
  try {
    slot
      .get$()
      .subscribe({
        next: (current) => (value = current),
        error: (error) => (emittedError = error),
      })
      .unsubscribe();
  } catch (error) {
    emittedError = error;
  }
  if (emittedError !== undefined) {
    return { value: NOT_READ, reason: `get$ failed (${emittedError?.message ?? emittedError})` };
  }
  if (value === NOT_READ) return { value, reason: 'get$ did not emit synchronously' };
  return { value };
}

/**
 * Puts `node` into the chrome control slot `name`, unless something is already there.
 * Returns true if it was set.
 */
export function setChromeControlIfEmpty(chrome, name, node, label = name) {
  const slot = chrome?.controls?.[name];
  if (typeof slot?.set !== 'function') {
    console.warn(`[searchguard] The header slot chrome.controls.${name} does not exist; the ${label} is not shown`);
    return false;
  }

  const { value, reason } = readSlotOnce(slot);
  if (value === NOT_READ) {
    console.warn(
      `[searchguard] Cannot check the header slot chrome.controls.${name} (${reason}); setting the ${label} anyway`
    );
  } else if (value !== null && value !== undefined) {
    console.warn(
      `[searchguard] The header slot chrome.controls.${name} is already used by another plugin; the ${label} is not shown`
    );
    return false;
  }

  slot.set(<MenuErrorBoundary name={label}>{node}</MenuErrorBoundary>);
  return true;
}

/** The tenant menu, right after the space picker. */
export function setTenantsMenu(chrome, node) {
  return setChromeControlIfEmpty(chrome, 'projectPicker', node, 'tenants menu');
}

/** The user menu, with the Search Guard logout. */
export function setUserMenu(chrome, node) {
  return setChromeControlIfEmpty(chrome, 'userMenu', node, 'user menu');
}
