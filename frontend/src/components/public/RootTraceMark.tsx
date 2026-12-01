import React from 'react';

interface RootTraceMarkProps {
  size?: number;
  themed?: boolean;
}

export const RootTraceMark: React.FC<RootTraceMarkProps> = ({ size = 32, themed = false }) => (
  <svg
    className={themed ? 'rt-mark rt-mark--themed' : 'rt-mark'}
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <rect x=".5" y=".5" width="31" height="31" rx="6" fill="var(--rt-mark-tile)" stroke="var(--rt-mark-border)" />
    <g stroke="var(--rt-mark-ink)" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5.3 27.7h21.4" strokeWidth="2.1" />
      <path d="M16 27.4V6.1M16 16.7c-1.2-3.7-3.5-6.2-6.1-8.2m6.1 8.2c1.2-3.7 3.5-6.2 6.1-8.2M16 18.5c-2.6-2.9-6.3-4.2-9.3-4.6m9.3 4.6c2.6-2.9 6.3-4.2 9.3-4.6M16 19.6c-2.1-1.6-5-1.6-6.4-.1m6.4.1c2.1-1.6 5-1.6 6.4-.1" strokeWidth="1.75" />
    </g>
    <g fill="var(--rt-mark-ink)">
      <circle cx="16" cy="5.9" r="2.4" />
      <circle cx="9.9" cy="8.5" r="2.25" />
      <circle cx="22.1" cy="8.5" r="2.25" />
      <circle cx="6.7" cy="13.9" r="2.35" />
      <circle cx="25.3" cy="13.9" r="2.35" />
      <circle cx="9.6" cy="19.5" r="1.35" />
      <circle cx="22.4" cy="19.5" r="1.35" />
    </g>
  </svg>
);

export const RootTraceWordmark: React.FC = () => <span className="rt-wordmark">RootTrace</span>;
