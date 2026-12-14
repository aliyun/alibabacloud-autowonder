import { Outlet } from 'react-router-dom';
import './SettingsCenter.css';

/** The settings body reuses the original settings pages directly; navigation lives in the rail panel and the body adds no extra page header. */
export function SettingsShell() {
  return (
    <div className="aw-detail-canvas settings-shell">
      <div className="aw-card settings-body-card">
        <div className="settings-content">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
