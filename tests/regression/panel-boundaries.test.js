import { readFileSync, readdirSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { quoteLayouts } from '../../sidepanel/panel/coordinator/layouts.js';

// A modal browser dialog also blocks Stop. Scan nested controllers even if
// today's interaction tests do not visit a particular error branch.
function blockingDialog(source) {
  return /(^|[^.\w])(?:(?:window|globalThis)\.)?(?:alert|confirm|prompt)\s*\(/m.test(
    source.replace(/\/\/.*$/gm, ''),
  );
}

test('all panel subdirectories remain free of blocking browser questions', () => {
  const files = readdirSync('sidepanel', { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.jsx?$/.test(file));
  expect(files.map((s) => s.replaceAll('\\', '/'))).toContain('panel/fill/dispatch.js');
  expect(files.filter((file) => blockingDialog(readFileSync('sidepanel/' + file, 'utf8')))).toEqual([]);
  expect(blockingDialog('window.confirm("continue?")')).toBe(true);
  expect(blockingDialog('alert("wait")')).toBe(true);
  expect(blockingDialog('globalThis.prompt("name")')).toBe(true);
});

test('layout scheduling does not depend on a manual fill controller', () => {
  const ports = {
    showStateNote: vi.fn(),
    renderSite: vi.fn(),
    get afterFill() {
      throw new Error('layout capture should only schedule itself again');
    },
  };
  const layout = quoteLayouts(ports);
  expect(layout.scheduleLayout).toBeTypeOf('function');
});
