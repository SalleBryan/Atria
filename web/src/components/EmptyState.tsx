/**
 * What a list or a panel says before it holds anything: what will appear
 * here, and the next step where there is one. One shape for every screen, so
 * an empty place reads as a beginning and not as a fault.
 */

import type { ComponentType, ReactNode } from "react";

export function EmptyState({
  icon: IconComponent,
  title,
  body,
  points,
  children,
}: {
  icon: ComponentType<{ size?: number }>;
  title: string;
  body?: string;
  /** What will be here, one short line each. */
  points?: { icon: ComponentType<{ size?: number }>; text: string }[];
  /** The next step, when this screen has one. */
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-shape" aria-hidden="true">
        <IconComponent size={30} />
      </span>
      <div className="empty-text">
        <p className="empty-title">{title}</p>
        {body && <p className="empty-body">{body}</p>}
        {points && (
          <ul className="empty-points">
            {points.map(({ icon: PointIcon, text }) => (
              <li key={text}>
                <PointIcon size={17} />
                {text}
              </li>
            ))}
          </ul>
        )}
        {children}
      </div>
    </div>
  );
}
