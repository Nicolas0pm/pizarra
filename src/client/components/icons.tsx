import type { ReactNode } from 'react';

const Svg = ({ children }: { children: ReactNode }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const Icons = {
  select: <Svg><path d="M5 3l14 8-6.5 1.5L10 19z" /></Svg>,
  hand: <Svg><path d="M8 13V5.5a1.5 1.5 0 013 0V12M11 11.5v-7a1.5 1.5 0 013 0V12M14 6.5a1.5 1.5 0 013 0V13M17 9.5a1.5 1.5 0 013 0v4.5a7 7 0 01-7 7h-1.5a6 6 0 01-5-2.7L4 14.5a1.6 1.6 0 012.6-1.9L8 14.5" /></Svg>,
  rectangle: <Svg><rect x="4" y="5" width="16" height="14" rx="1.5" /></Svg>,
  diamond: <Svg><path d="M12 3l9 9-9 9-9-9z" /></Svg>,
  ellipse: <Svg><ellipse cx="12" cy="12" rx="9" ry="7.5" /></Svg>,
  arrow: <Svg><path d="M5 19L19 5M10 5h9v9" /></Svg>,
  line: <Svg><path d="M5 19L19 5" /></Svg>,
  freedraw: <Svg><path d="M4 17c3-6 5-9 7-9s1 5 3 5 3-4 6-6" /></Svg>,
  text: <Svg><path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6" /></Svg>,
  eraser: <Svg><path d="M8 20h12M5.6 15.6l8.5-8.5a2 2 0 012.8 0l2 2a2 2 0 010 2.8L12 18.8a2 2 0 01-1.4.6H8.4a2 2 0 01-1.4-.6l-1.4-1.4a2 2 0 010-2.8zM9.5 11.7l5 5" /></Svg>,
  lock: <Svg><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></Svg>,
  unlock: <Svg><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 017.5-2" /></Svg>,
  undo: <Svg><path d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3" /></Svg>,
  redo: <Svg><path d="M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3" /></Svg>,
  menu: <Svg><path d="M4 7h16M4 12h16M4 17h16" /></Svg>,
  share: <Svg><circle cx="18" cy="5.5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="18.5" r="2.5" /><path d="M8.2 10.8l7.6-4M8.2 13.2l7.6 4" /></Svg>,
  trash: <Svg><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3" /></Svg>,
  users: <Svg><circle cx="9" cy="8" r="3.2" /><path d="M3 19.5c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M15.5 5.2a3 3 0 010 5.6M17.5 14.4c2 .7 3.5 2.6 3.5 5.1" /></Svg>,
  link: <Svg><path d="M10 14a4.5 4.5 0 006.4 0l3-3a4.5 4.5 0 00-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 00-6.4 0l-3 3a4.5 4.5 0 006.4 6.4l1-1" /></Svg>,
  exit: <Svg><path d="M14 4h4a2 2 0 012 2v12a2 2 0 01-2 2h-4" /><path d="M10 16l-4-4 4-4M6 12h10" /></Svg>,
  plus: <Svg><path d="M12 5v14M5 12h14" /></Svg>,
  enter: <Svg><path d="M10 4H6a2 2 0 00-2 2v12a2 2 0 002 2h4" /><path d="M14 16l4-4-4-4M18 12H8" /></Svg>,
  copy: <Svg><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" /></Svg>,
  front: <Svg><rect x="9" y="9" width="11" height="11" rx="1.5" fill="currentColor" fillOpacity=".25" /><path d="M15 9V5.5A1.5 1.5 0 0013.5 4h-8A1.5 1.5 0 004 5.5v8A1.5 1.5 0 005.5 15H9" strokeDasharray="2 2" /></Svg>,
  back: <Svg><rect x="4" y="4" width="11" height="11" rx="1.5" fill="currentColor" fillOpacity=".25" /><path d="M15 9h3.5A1.5 1.5 0 0120 10.5v8a1.5 1.5 0 01-1.5 1.5h-8A1.5 1.5 0 019 18.5V15" strokeDasharray="2 2" /></Svg>,
  image: <Svg><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="M21 16l-5-5-8 8" /></Svg>,
  save: <Svg><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></Svg>,
  open: <Svg><path d="M12 20V9M7 14l5-5 5 5M5 4h14" /></Svg>,
  fit: <Svg><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Svg>,
};
