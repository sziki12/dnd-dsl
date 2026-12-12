import { describe, expect, it } from 'vitest';
import { evaluateExpression, isObjectResult } from './expression-evaluator';

describe('evaluateExpression on a raw overlay value', () => {
  it('turns a record into an object result', () => {
    expect(evaluateExpression({ Gold: 5, Bag: { Coins: 2 } } as never, { variableName: 'Backup' })).toEqual({
      name: 'Backup',
      staticProperties: {
        Gold: 5,
        Bag: { name: 'Bag', staticProperties: { Coins: 2 }, computedPropertyDecls: [] },
      },
      computedPropertyDecls: [],
    });
  });

  it('turns the records inside a list into object results', () => {
    const list = evaluateExpression([{ Gold: 5 }, 3] as never) as unknown[];
    expect(isObjectResult(list[0]) && list[0].staticProperties).toEqual({ Gold: 5 });
    expect(list[1]).toBe(3);
  });
});
