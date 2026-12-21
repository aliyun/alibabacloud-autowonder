import { describe, expect, it } from 'vitest';
import { attachTemplate, validateListeners } from './bindings';
import type { ListenerTemplate } from './api';

const template: ListenerTemplate = {
  templateKey: 'reviews', templateVersion: 2, ready: true, deployed: true,
  definition: {
    name: 'Reviews', defaultIntervalSeconds: 900, maxConcurrency: 10,
    properties: [], context: [], script: 'async function check() { return { events: [] }; }',
    events: [
      { key: 'change', name: 'Change', stop: false },
      { key: 'end', name: 'End', stop: true },
    ],
  },
};

describe('ordinary step listener bindings', () => {
  it('pins the version with one record-only route for every event, independent of stop conditions', () => {
    expect(attachTemplate(template)).toEqual({
      templateRef: { templateKey: 'reviews', templateVersion: 2 },
      onEvent: { change: { action: 'record' }, end: { action: 'record' } },
    });
    expect(validateListeners({ listenerBindings: [] })).toBeUndefined();
  });

  it('requires both handoff references, without coercing large IDs', () => {
    const check = (agentRef: string, sdlcRef: string) => {
      const binding = attachTemplate(template);
      binding.onEvent.change = { action: 'handoff', agentRef, sdlcRef };
      return validateListeners({ listenerBindings: [binding] });
    };
    expect(check('10', '')).toBeTruthy();
    expect(check('', '10')).toBeTruthy();
    expect(check('334208147726012417', '10')).toBeUndefined();
  });
});
