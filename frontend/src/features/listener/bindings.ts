import { i18n } from '@/shared/i18n';
import type { ListenerBinding, ListenerStepFields, ListenerTemplate, TemplateRef } from './api';

export const refKey = ({ templateKey, templateVersion }: TemplateRef) => `${templateKey}@${templateVersion}`;

export function attachTemplate({ templateKey, templateVersion, definition }: ListenerTemplate): ListenerBinding {
  return {
    templateRef: { templateKey, templateVersion },
    onEvent: Object.fromEntries(definition.events.map(({ key }) => [key, { action: 'record' }])),
  };
}

export function validateListeners(step?: ListenerStepFields) {
  for (const binding of step?.listenerBindings ?? []) {
    for (const route of Object.values(binding.onEvent)) {
      if (route.action === 'handoff' && (!route.agentRef || !route.sdlcRef)) {
        return i18n.t('listener:binding.handoffRequired');
      }
    }
  }
}
