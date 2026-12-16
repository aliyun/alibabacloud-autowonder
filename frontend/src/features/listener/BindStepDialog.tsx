import { Alert, Button, Drawer, Spin } from 'antd';
import { useTranslation } from 'react-i18next';
import { useTemplates } from './api';
import { refKey } from './bindings';
import type { ListenerTemplate } from './api';
import type { SdlcStep } from '../sdlc/api';

interface Props {
  listenerRef: string;
  steps: SdlcStep[];
  locked: boolean;
  onClose: () => void;
  onSelect: (step: SdlcStep, listener: ListenerTemplate) => void;
}

export function BindStepDialog({ listenerRef, steps, locked, onClose, onSelect }: Props) {
  const { t } = useTranslation('listener');
  const { data, isLoading, isError } = useTemplates();
  const listener = data?.find(item => refKey(item) === listenerRef && item.ready && item.deployed);
  const choices = steps.map(step => <div className="aw-listener-between" key={step.id}>
    <div><strong>{step.name}</strong><small className="aw-listener-description">{step.instructionMd}</small></div>
    <Button onClick={() => listener && onSelect(step, listener)}>
      {t(step.listenerBindings?.length ? 'binding.view' : 'binding.choose')}
    </Button>
  </div>);
  return <Drawer open width={610} title={t('binding.start')} onClose={onClose}>
    <div className="aw-listener-stack">
      {isLoading ? <Spin /> : !listener ? <Alert type="warning" message={t(isError ? 'loadError' : 'binding.notReady')} /> : <>
        <strong>{t('version', { name: listener.definition.name, version: listener.templateVersion })}</strong>
        {locked || !steps.length ? <Alert type="info" message={t(locked ? 'binding.locked' : 'binding.noSteps')} /> : <>
          <span>{t('binding.prompt')}</span>
          {choices}
        </>}
      </>}
    </div>
  </Drawer>;
}
