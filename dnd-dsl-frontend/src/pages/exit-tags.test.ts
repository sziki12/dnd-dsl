import { describe, expect, test } from 'vitest';
import {
  MAX_RULES,
  OPACITY_MAX,
  OPACITY_MIN,
  SUFFIX_MAX,
  WIDTH_MAX,
  WIDTH_MIN,
  arrowMarkerId,
  collectExitTags,
  constantValue,
  exitTags,
  findRule,
  markerColors,
  removeTagRule,
  resolveTagStyle,
  ruleMatches,
  sanitizeTagRules,
  setTagStyle,
  type TagRule,
} from './exit-tags';

const bool = (val: boolean, isNegated?: boolean) => ({ $type: 'BoolVal', val, ...(isNegated ? { isNegated } : {}) });
const int = (val: number, isNegative?: boolean) => ({ $type: 'IntVal', val, ...(isNegative ? { isNegative } : {}) });
const str = (val: string) => ({ $type: 'StringVal', val });

describe('constantValue', () => {
  test('reads numbers, booleans and strings', () => {
    expect(constantValue(int(3))).toBe(3);
    expect(constantValue(int(3, true))).toBe(-3);
    expect(constantValue(bool(true))).toBe(true);
    expect(constantValue(bool(true, true))).toBe(false);
    expect(constantValue(bool(false))).toBe(false);
    expect(constantValue(str('gold'))).toBe('gold');
  });

  test('anything else has no simple value', () => {
    for (const other of [undefined, null, 5, 'x', {}, { $type: 'ListLiteral', items: [] }, { $type: 'ObjectDeclaration' }, { $type: 'IntVal', val: 'x' }]) {
      expect(constantValue(other)).toBeUndefined();
    }
  });
});

describe('exitTags', () => {
  test('a tag with no value, and tags with values as text', () => {
    expect(exitTags([
      { tag: 'Hidden', value: bool(true) },
      { tag: 'Locked' },
      { tag: 'Cost', value: int(5) },
      { tag: 'Key', value: str('iron') },
    ])).toEqual([
      { tag: 'Hidden', value: 'true' },
      { tag: 'Locked' },
      { tag: 'Cost', value: '5' },
      { tag: 'Key', value: 'iron' },
    ]);
  });

  test('a value that is not a simple constant leaves the tag without one', () => {
    expect(exitTags([{ tag: 'Loot', value: { $type: 'ListLiteral' } }])).toEqual([{ tag: 'Loot' }]);
  });

  test('no identifiers, or unusable ones, give nothing', () => {
    expect(exitTags(undefined)).toEqual([]);
    expect(exitTags([{ tag: '' }, { tag: 5 }, {}])).toEqual([]);
  });
});

describe('collectExitTags', () => {
  const location = {
    exits: [{ identifiers: [{ tag: 'Hidden', value: bool(true) }, { tag: 'Locked' }] }],
    sublocations: [
      { exits: [{ identifiers: [{ tag: 'Hidden', value: bool(false) }] }, { identifiers: [] }] },
      { exits: [{ identifiers: [{ tag: 'Hidden', value: bool(true) }] }] },
      {},
    ],
  };

  test('lists each tag once, then each value seen with it, sorted', () => {
    expect(collectExitTags(location)).toEqual([
      { tag: 'Hidden' },
      { tag: 'Hidden', value: 'false' },
      { tag: 'Hidden', value: 'true' },
      { tag: 'Locked' },
    ]);
  });

  test('nothing for a location without tags, or none at all', () => {
    expect(collectExitTags({ exits: [{ identifiers: [] }] })).toEqual([]);
    expect(collectExitTags(undefined)).toEqual([]);
  });
});

describe('resolveTagStyle', () => {
  const rules: TagRule[] = [
    { tag: 'Hidden', style: { color: '#111111', dash: true } },
    { tag: 'Hidden', value: 'true', style: { color: '#222222', opacity: 0.4, suffix: '!' } },
    { tag: 'Locked', style: { width: 3, suffix: '?' } },
  ];

  test('a rule without a value matches the tag whatever its value', () => {
    expect(ruleMatches(rules[0], [{ tag: 'Hidden', value: 'false' }])).toBe(true);
    expect(ruleMatches(rules[0], [{ tag: 'Hidden' }])).toBe(true);
    expect(ruleMatches(rules[0], [{ tag: 'Other' }])).toBe(false);
  });

  test('a rule with a value matches only that value', () => {
    expect(ruleMatches(rules[1], [{ tag: 'Hidden', value: 'true' }])).toBe(true);
    expect(ruleMatches(rules[1], [{ tag: 'Hidden', value: 'false' }])).toBe(false);
    expect(ruleMatches(rules[1], [{ tag: 'Hidden' }])).toBe(false);
  });

  test('later rules replace earlier fields, the rest carry through', () => {
    expect(resolveTagStyle(rules, [{ tag: 'Hidden', value: 'true' }])).toEqual({ color: '#222222', dash: true, opacity: 0.4, suffix: '!' });
    expect(resolveTagStyle(rules, [{ tag: 'Hidden', value: 'false' }])).toEqual({ color: '#111111', dash: true, suffix: '' });
  });

  test('suffixes of every matching rule are joined, tag-wide rules first', () => {
    expect(resolveTagStyle(rules, [{ tag: 'Locked' }, { tag: 'Hidden', value: 'true' }]).suffix).toBe('?!');
  });

  test('a rule for one value beats the tag-wide rule even when it was created first', () => {
    const valueFirst: TagRule[] = [
      { tag: 'Hidden', value: 'true', style: { color: '#222222' } },
      { tag: 'Hidden', style: { color: '#111111', dash: true } },
    ];
    expect(resolveTagStyle(valueFirst, [{ tag: 'Hidden', value: 'true' }])).toEqual({ color: '#222222', dash: true, suffix: '' });
    expect(resolveTagStyle(valueFirst, [{ tag: 'Hidden', value: 'false' }])).toEqual({ color: '#111111', dash: true, suffix: '' });
  });

  test('between rules of the same kind, the later one wins', () => {
    const two: TagRule[] = [{ tag: 'A', style: { color: '#111111' } }, { tag: 'B', style: { color: '#222222' } }];
    expect(resolveTagStyle(two, [{ tag: 'A' }, { tag: 'B' }]).color).toBe('#222222');
    expect(resolveTagStyle(two, [{ tag: 'B' }, { tag: 'A' }]).color).toBe('#222222');
  });

  test('no matching rule, or no tags: nothing changes', () => {
    expect(resolveTagStyle(rules, [{ tag: 'Other' }])).toEqual({ suffix: '' });
    expect(resolveTagStyle(rules, [])).toEqual({ suffix: '' });
    expect(resolveTagStyle([], [{ tag: 'Hidden' }])).toEqual({ suffix: '' });
  });

  test('an explicit "solid" from a later rule beats an earlier "dashed"', () => {
    const solid: TagRule[] = [{ tag: 'A', style: { dash: true } }, { tag: 'A', style: { dash: false } }];
    expect(resolveTagStyle(solid, [{ tag: 'A' }]).dash).toBe(false);
  });
});

describe('setTagStyle', () => {
  test('creates a rule for a new tag', () => {
    expect(setTagStyle([], 'Hidden', undefined, { color: '#aabbcc' })).toEqual([{ tag: 'Hidden', style: { color: '#aabbcc' } }]);
  });

  test('a value gets its own rule beside the tag-wide one', () => {
    let rules = setTagStyle([], 'Hidden', undefined, { dash: true });
    rules = setTagStyle(rules, 'Hidden', 'true', { opacity: 0.5 });
    expect(rules).toEqual([
      { tag: 'Hidden', style: { dash: true } },
      { tag: 'Hidden', value: 'true', style: { opacity: 0.5 } },
    ]);
  });

  test('changing a field keeps the others and the rule keeps its place', () => {
    let rules = setTagStyle([], 'A', undefined, { color: '#111111' });
    rules = setTagStyle(rules, 'B', undefined, { width: 2 });
    rules = setTagStyle(rules, 'A', undefined, { dash: true });
    expect(rules.map(r => r.tag)).toEqual(['A', 'B']);
    expect(findRule(rules, 'A')?.style).toEqual({ color: '#111111', dash: true });
  });

  test('clearing the last field removes the rule; an empty suffix clears the suffix', () => {
    let rules = setTagStyle([], 'A', undefined, { color: '#111111', suffix: '!' });
    rules = setTagStyle(rules, 'A', undefined, { suffix: '' });
    expect(findRule(rules, 'A')?.style).toEqual({ color: '#111111' });
    rules = setTagStyle(rules, 'A', undefined, { color: undefined });
    expect(rules).toEqual([]);
  });

  test('clearing something that was never set does nothing', () => {
    expect(setTagStyle([], 'A', undefined, { color: undefined })).toEqual([]);
  });

  test('does not change the rules it was given', () => {
    const rules: TagRule[] = [{ tag: 'A', style: { color: '#111111' } }];
    setTagStyle(rules, 'A', undefined, { width: 2 });
    expect(rules).toEqual([{ tag: 'A', style: { color: '#111111' } }]);
  });

  test('removeTagRule takes out only that rule', () => {
    const rules: TagRule[] = [{ tag: 'A', style: { dash: true } }, { tag: 'A', value: 'x', style: { dash: true } }];
    expect(removeTagRule(rules, 'A', 'x')).toEqual([rules[0]]);
    expect(removeTagRule(rules, 'A')).toEqual([rules[1]]);
  });
});

describe('sanitizeTagRules', () => {
  test('keeps a valid rule', () => {
    const rules: TagRule[] = [{ tag: 'Hidden', value: 'true', style: { color: '#abcdef', width: 2, dash: true, opacity: 0.5, suffix: 'x' } }];
    expect(sanitizeTagRules(rules)).toEqual(rules);
  });

  test('anything that is not a list gives none', () => {
    for (const bad of [undefined, null, 'x', 3, {}]) expect(sanitizeTagRules(bad)).toEqual([]);
  });

  test('drops entries with no usable tag or with nothing to apply', () => {
    expect(sanitizeTagRules([
      null, 5, { style: { dash: true } }, { tag: '', style: { dash: true } }, { tag: 'A' }, { tag: 'A', style: {} },
      { tag: 'A', style: { color: 'red' } }, { tag: 'x'.repeat(101), style: { dash: true } },
    ])).toEqual([]);
  });

  test('clamps width and opacity, lower-cases colours, ignores wrongly typed fields', () => {
    const [rule] = sanitizeTagRules([{ tag: 'A', style: { width: 99, opacity: 0, color: '#ABCDEF', dash: 'yes' } }]);
    expect(rule.style).toEqual({ width: WIDTH_MAX, opacity: OPACITY_MIN, color: '#abcdef' });
    expect(sanitizeTagRules([{ tag: 'A', style: { width: -4, opacity: 9 } }])[0].style).toEqual({ width: WIDTH_MIN, opacity: OPACITY_MAX });
    expect(sanitizeTagRules([{ tag: 'A', style: { width: NaN, dash: true } }])[0].style).toEqual({ dash: true });
  });

  test('a suffix loses control characters and is cut to a few characters; blank is dropped', () => {
    expect(sanitizeTagRules([{ tag: 'A', style: { suffix: 'a\nb\u0007c' } }])[0].style.suffix).toBe('abc');
    expect(sanitizeTagRules([{ tag: 'A', style: { suffix: 'abcdefghij' } }])[0].style.suffix).toHaveLength(SUFFIX_MAX);
    expect(sanitizeTagRules([{ tag: 'A', style: { suffix: '   ', dash: true } }])[0].style).toEqual({ dash: true });
  });

  test('a suffix counts characters, not code units, so an emoji is not split', () => {
    const [rule] = sanitizeTagRules([{ tag: 'A', style: { suffix: '\u{1F512}\u{1F512}\u{1F512}\u{1F512}\u{1F512}\u{1F512}\u{1F512}' } }]);
    expect(Array.from(rule.style.suffix!)).toHaveLength(SUFFIX_MAX);
  });

  test('keeps at most MAX_RULES', () => {
    const many = Array.from({ length: MAX_RULES + 10 }, (_, i) => ({ tag: `T${i}`, style: { dash: true } }));
    expect(sanitizeTagRules(many)).toHaveLength(MAX_RULES);
  });
});

describe('markerColors', () => {
  test('distinct lower-case colours without the hash', () => {
    const rules: TagRule[] = [
      { tag: 'A', style: { color: '#AABBCC' } },
      { tag: 'B', style: { color: '#aabbcc' } },
      { tag: 'C', style: { color: '#112233' } },
      { tag: 'D', style: { dash: true } },
    ];
    expect(markerColors(rules)).toEqual(['aabbcc', '112233']);
    expect(arrowMarkerId('aabbcc')).toBe('map-arrow-aabbcc');
  });
});
