// SPDX-License-Identifier: GPL-3.0-or-later
import {describe, expect, it, vi} from 'vitest';

import {createLogger} from '../../../src/lib/logger.js';

const TOKEN = 'sk-ant-oat01-vK9xQ2mZ7pLr4tN8wYbA3cEfGhJkMnPqRsTuVwXyZ012345';
const LEVELS = ['debug', 'log', 'info', 'warn', 'error'];

const makeSink = () => Object.fromEntries(LEVELS.map(level => [level, vi.fn()]));

// GNOME 46 / 47: an Extension with no getLogger().
const oldExtension = () => ({metadata: {name: 'AI Usage'}});

// GNOME 48+: the shell hands back a logger that adds the prefix itself.
const newExtension = native => ({
    metadata: {name: 'AI Usage'},
    getLogger: () => native,
});

describe('createLogger on a shell without getLogger (GNOME 46, 47)', () => {
    it('writes to the sink with the same [Name] prefix the native logger adds', () => {
        const sink = makeSink();
        const log = createLogger(oldExtension(), sink);

        log.warn('network is down');

        expect(sink.warn).toHaveBeenCalledTimes(1);
        expect(sink.warn).toHaveBeenCalledWith('[AI Usage] network is down');
    });

    it.each(LEVELS)('routes %s to the matching console method and no other', level => {
        const sink = makeSink();
        createLogger(oldExtension(), sink)[level]('hello');

        expect(sink[level]).toHaveBeenCalledOnce();
        for (const other of LEVELS.filter(name => name !== level))
            expect(sink[other]).not.toHaveBeenCalled();
    });

    it('defaults to the global console', () => {
        const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
        createLogger(oldExtension()).info('hi');

        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith('[AI Usage] hi');
        spy.mockRestore();
    });
});

describe('createLogger on a shell with getLogger (GNOME 48+)', () => {
    it('uses the native logger and adds no prefix of its own', () => {
        const native = makeSink();
        const sink = makeSink();
        const log = createLogger(newExtension(native), sink);

        log.error('helper crashed');

        expect(native.error).toHaveBeenCalledTimes(1);
        expect(native.error).toHaveBeenCalledWith('helper crashed');
        expect(sink.error).not.toHaveBeenCalled();
    });

    it.each(LEVELS)('routes %s to the matching native method', level => {
        const native = makeSink();
        createLogger(newExtension(native), makeSink())[level]('hello');

        expect(native[level]).toHaveBeenCalledTimes(1);
        expect(native[level]).toHaveBeenCalledWith('hello');
    });

    it('asks for the native logger once, not on every line', () => {
        const getLogger = vi.fn(() => makeSink());
        const log = createLogger({metadata: {name: 'AI Usage'}, getLogger}, makeSink());

        log.info('a');
        log.info('b');

        expect(getLogger).toHaveBeenCalledOnce();
    });

    it('treats a getLogger that is not a function as absent', () => {
        const sink = makeSink();
        const log = createLogger({metadata: {name: 'AI Usage'}, getLogger: 'nope'}, sink);

        log.info('hi');

        expect(sink.info).toHaveBeenCalledTimes(1);
        expect(sink.info).toHaveBeenCalledWith('[AI Usage] hi');
    });
});

describe('createLogger never lets a credential through', () => {
    it('redacts on the fallback path', () => {
        const sink = makeSink();
        createLogger(oldExtension(), sink).error(`rejected ${TOKEN}`);

        const [line] = sink.error.mock.calls[0];
        expect(line).not.toContain(TOKEN);
        expect(line).toBe('[AI Usage] rejected [redacted]');
    });

    it('redacts on the native path too', () => {
        const native = makeSink();
        createLogger(newExtension(native), makeSink()).error(`rejected ${TOKEN}`);

        expect(native.error).toHaveBeenCalledTimes(1);
        expect(native.error).toHaveBeenCalledWith('rejected [redacted]');
    });

    it('redacts a secret inside an Error handed in whole', () => {
        const native = makeSink();
        createLogger(newExtension(native), makeSink())
            .warn(new Error('{"accessToken":"short","keep":"me"}'));

        const [line] = native.warn.mock.calls[0];
        expect(line).not.toContain('short');
        expect(line).toContain('[redacted]');
    });
});
