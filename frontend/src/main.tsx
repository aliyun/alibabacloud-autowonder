import React from 'react';
import ReactDOM from 'react-dom/client';
import { InspectProvider } from '@uxerjs/universal-inspector/react';
import { App } from './app/App';
import { ContentErrorBoundary } from './shared/components/ContentErrorBoundary';
import { LocaleProvider } from './shared/i18n/LocaleProvider';
import { useAuthStore } from './shared/auth/store';
import { restoreMissingUserProfile } from './shared/api/client';

const previewLocale = import.meta.env.DEV && ['/office-preview', '/office-demo'].includes(window.location.pathname) ? 'zh-CN' : undefined;

// 持久化会话可能停在「有令牌、缺 user」的半登录状态（刷新也不自愈），启动后补拉身份。
const repairMissingProfile = () => { void restoreMissingUserProfile(); };
if (useAuthStore.persist.hasHydrated()) repairMissingProfile();
else useAuthStore.persist.onFinishHydration(repairMissingProfile);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LocaleProvider guestLocale={previewLocale}>
      <ContentErrorBoundary>
        <InspectProvider>
          <App />
        </InspectProvider>
      </ContentErrorBoundary>
    </LocaleProvider>
  </React.StrictMode>,
);
