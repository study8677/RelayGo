import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('selected comparison items stay visible and removable on mobile', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const override = '@media(max-width:600px){.compare-bar{flex-wrap:wrap;gap:8px}.compare-bar #compareNames{display:flex;flex-wrap:wrap;gap:6px}}';
  assert.ok(css.includes(override), 'mobile compare override is present');
  assert.ok(
    css.indexOf(override) > css.indexOf('#compareNames{display:none}'),
    'override comes after the rule that hid the selected items',
  );
});
