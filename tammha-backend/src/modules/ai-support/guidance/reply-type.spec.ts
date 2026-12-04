import { parseGuidance } from './guidance.schema';

/** QA 47: the kind of reply (out of scope / no info / insufficient data) */
describe('guidance reply type', () => {
  const base = {
    summary: 's',
    answer: 'a',
    recommendations: [],
    nextSteps: [],
    taskSuggestions: [],
    milestoneSuggestions: [],
    handbookReferences: [],
    risks: [],
    confidence: 'HIGH',
  };

  it('defaults to ANSWER when the model leaves it out (older answers)', () => {
    const g = parseGuidance(JSON.stringify(base), []);
    expect(g.replyType).toBe('ANSWER');
    expect(g.missingInfo).toEqual([]);
  });

  it('keeps OUT_OF_SCOPE and drops missing items for it', () => {
    const g = parseGuidance(
      JSON.stringify({
        ...base,
        replyType: 'OUT_OF_SCOPE',
        missingInfo: ['x'],
      }),
      [],
    );
    expect(g.replyType).toBe('OUT_OF_SCOPE');
    expect(g.missingInfo).toEqual([]);
  });

  it('lists what is missing for INSUFFICIENT_DATA', () => {
    const g = parseGuidance(
      JSON.stringify({
        ...base,
        replyType: 'INSUFFICIENT_DATA',
        missingInfo: ['نبذة المشروع', '', 'الأهداف'],
      }),
      [],
    );
    expect(g.replyType).toBe('INSUFFICIENT_DATA');
    expect(g.missingInfo).toEqual(['نبذة المشروع', 'الأهداف']);
  });

  it('an unknown value becomes ANSWER', () => {
    const g = parseGuidance(
      JSON.stringify({ ...base, replyType: 'WHATEVER' }),
      [],
    );
    expect(g.replyType).toBe('ANSWER');
  });
});
