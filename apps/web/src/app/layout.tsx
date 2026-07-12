import './globals.css';
import type { ReactNode } from 'react';

export const metadata = { title: '文脉 · 写作台', description: 'wenmai 本地写作智能体' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
