import type { ReactNode } from 'react';

/** Dashboard section container: title (optionally with a subtitle) and right-side filters on one row, wrapping naturally on narrow screens. */
export function DashboardSection({ title, subtitle, toolbar, children }: {
  title: string;
  subtitle?: string;
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-dashboard-section">
      <div className="space-dashboard-section-head">
        <div className="space-dashboard-section-heading">
          <h2 className="space-dashboard-section-title">{title}</h2>
          {subtitle != null && <p className="space-dashboard-section-subtitle">{subtitle}</p>}
        </div>
        {toolbar != null && <div className="space-dashboard-toolbar">{toolbar}</div>}
      </div>
      {children}
    </section>
  );
}
