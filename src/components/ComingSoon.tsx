import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/** 準備中の機能の案内。何ができるようになる予定かだけを短く伝える */
export function ComingSoon({ icon, title, lead, plans, children }: {
  icon: IconName;
  title: string;
  lead: string;
  plans: string[];
  children?: ReactNode;
}) {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>{title} <span className="soon big-soon">準備中</span></h1>
          <p className="muted">{lead}</p>
        </div>
      </header>
      <section className="card coming-soon">
        <Icon name={icon} size={40} />
        <div className="big">この機能は準備中です</div>
        <p className="muted">公開までもう少しお待ちください。できるようになる予定のこと：</p>
        <ul className="plan-list">
          {plans.map((p) => <li key={p}>{p}</li>)}
        </ul>
      </section>
      {children}
    </div>
  );
}
