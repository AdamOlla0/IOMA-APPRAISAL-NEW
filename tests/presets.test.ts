import assert from 'node:assert/strict';
import { FORM_PRESETS } from '../src/presets';
import { validateFormTemplate, simulateTemplate, templateWarnings, ensureVisibleKraSection } from '../src/formTemplate';

for (const preset of FORM_PRESETS) {
  const template = ensureVisibleKraSection(preset.build(new Date().toISOString(), 'test'));
  assert.deepEqual(validateFormTemplate(template), [], `${preset.id} must validate`);
  const sim = simulateTemplate(template);
  assert.equal(sim[0].score, 0, `${preset.id}: lowest rating on min-max scores 0`);
  assert.equal(sim[2].score, 100, `${preset.id}: top rating scores 100`);
  assert.ok(sim[1].band, `${preset.id}: mid-scale lands in a band`);
  assert.equal(templateWarnings(template).filter(w => /placeholder/.test(w)).length, 0, `${preset.id} has no placeholders`);
}
console.log('Preset library tests passed');
