import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { injectShell, openSaveStore } from '../src/desktop/save-store';

const dir = (): string => mkdtempSync(join(tmpdir(), 'bonk-save-'));

describe('the shell save file', () => {
  it('starts empty, keeps what is set, and reads it back', () => {
    const file = join(dir(), 'nested', 'save.json');
    const a = openSaveStore(file);
    expect(a.all()).toEqual({});
    a.set('game.run', '{"leg":2}');
    a.set('game.name', 'Mossy Heron');
    a.del('game.name');
    a.del('never.there');
    a.flush();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ v: 1, keys: { 'game.run': '{"leg":2}' } });
    expect(openSaveStore(file).all()).toEqual({ 'game.run': '{"leg":2}' });
  });

  it('writes nothing when nothing changed, and leaves no temp file behind', () => {
    const d = dir(), file = join(d, 'save.json');
    const a = openSaveStore(file);
    a.flush();
    expect(readdirSync(d)).toEqual([]);
    a.set('k', 'v');
    a.set('k', 'v');
    a.flush();
    expect(readdirSync(d)).toEqual(['save.json']);
  });

  it('debounces: a burst of writes is one file write, soon after', async () => {
    const file = join(dir(), 'save.json');
    const a = openSaveStore(file, () => {}, 20);
    a.set('a', '1');
    a.set('b', '2');
    expect(() => readFileSync(file)).toThrow();
    await new Promise((r) => setTimeout(r, 80));
    expect(JSON.parse(readFileSync(file, 'utf8')).keys).toEqual({ a: '1', b: '2' });
  });

  it('never overwrites a save it cannot read: it is moved aside', () => {
    const d = dir(), file = join(d, 'save.json');
    writeFileSync(file, '{"v":1,"keys":{"a":"1"');
    const said: string[] = [];
    const a = openSaveStore(file, (m) => said.push(m));
    expect(a.all()).toEqual({});
    const left = readdirSync(d);
    expect(left.length).toBe(1);
    expect(left[0]).toMatch(/^save\.json\.bad-\d+$/);
    expect(readFileSync(join(d, left[0]), 'utf8')).toBe('{"v":1,"keys":{"a":"1"');
    expect(said.join(' ')).toMatch(/unreadable/);
    a.set('b', '2');
    a.flush();
    expect(readdirSync(d).sort()).toEqual([left[0], 'save.json'].sort());
  });

  it('drops values that are not strings rather than handing the page something else', () => {
    const file = join(dir(), 'save.json');
    writeFileSync(file, JSON.stringify({ v: 1, keys: { ok: 'yes', n: 3, o: { x: 1 }, z: null } }));
    expect(openSaveStore(file).all()).toEqual({ ok: 'yes' });
  });
});

describe('telling the page before its scripts run', () => {
  it('puts the script first in the head', () => {
    const out = injectShell('<!doctype html><html><head lang="en"><script src="a.js"></script></head></html>', { desktop: true });
    expect(out).toBe('<!doctype html><html><head lang="en"><script>window.__bonkShell={"desktop":true};</script><script src="a.js"></script></head></html>');
    expect(injectShell('<p>bare</p>', 1)).toBe('<script>window.__bonkShell=1;</script><p>bare</p>');
  });

  it('a save value cannot close the script tag or break the literal', () => {
    const evil = '</script><script>alert(1)</script>\u2028\u2029';
    const out = injectShell('<head></head>', { store: { k: evil } });
    expect(out.match(/<\/script>/g)?.length).toBe(1);
    expect(out).not.toMatch(/[\u2028\u2029]/);
    const js = out.slice(out.indexOf('=') + 1, out.lastIndexOf(';</script>'));
    expect((new Function(`return ${js}`)() as { store: { k: string } }).store.k).toBe(evil);
  });
});
