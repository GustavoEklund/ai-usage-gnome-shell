// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Gustavo Eklund
//
// One logger, whichever GNOME Shell is running.
//
// GNOME 48 added Extension.getLogger(), which prefixes every line with the
// extension's name, so the journal says whose line it is. GNOME 46 and 47 have no
// such method, and a bare console.warn() there carries no name at all. This picks
// the native logger when the shell has one and builds the same `[Name] message`
// line when it does not, so the journal reads identically on every version.
//
// It asks "does the method exist" rather than "is the version at least 48", which
// is what the GNOME extension guide recommends for targeting older shells: it is
// correct on a distribution that backports the method, and it needs no version
// parsing to get wrong.
//
// Two deliberate limits on the shape of the API:
//
//   * Five levels only (debug, log, info, warn, error), because those are what
//     both paths provide. The native logger also has assert(), trace() and
//     group(); using them would work on 48+ and throw on 46. Mind that GLib drops
//     debug and info unless G_MESSAGES_DEBUG is set (measured on GJS 1.88), so
//     only log, warn and error reach the journal by default.
//   * One value per call, always redacted. The project rule is that nothing that
//     could hold a credential reaches a log, and the helper reads OAuth tokens.
//     Redacting here makes that true by construction rather than by every call
//     site remembering to do it, and a single argument leaves no way to hand an
//     object past the filter.

import {redact} from './redact.js';

const LEVELS = ['debug', 'log', 'info', 'warn', 'error'];

/**
 * What GNOME 48+ does natively, for shells that lack it.
 *
 * @param {string} name
 * @param {object} sink
 * @returns {{[level: string]: function(string): void}}
 */
function prefixed(name, sink) {
    return Object.fromEntries(
        LEVELS.map(level => [level, message => sink[level](`[${name}] ${message}`)]));
}

/**
 * @param {object} extension An Extension instance: `metadata.name`, and
 *   `getLogger()` on GNOME 48 and newer.
 * @param {object} [sink] Where the fallback writes. The global console by default.
 * @returns {{[level: string]: function(*): void}} debug, log, info, warn and
 *   error, each taking a single value.
 */
export function createLogger(extension, sink = console) {
    const target = typeof extension.getLogger === 'function'
        ? extension.getLogger()
        : prefixed(extension.metadata.name, sink);

    return Object.fromEntries(
        LEVELS.map(level => [level, message => target[level](redact(message))]));
}
