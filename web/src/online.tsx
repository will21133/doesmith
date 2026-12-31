// What differs in the version that runs on a web page (npm run online).
import { Download, Star } from 'lucide-react';
import { getLang } from './i18n.ts';

export const ONLINE = import.meta.env.MODE === 'online';

/** Shown where the desktop app offers to connect an AI assistant, which a web page cannot do: the code, and the desktop app. */
export function DesktopLink({ app, className, size = 14 }: { app: string; className?: string; size?: number }) {
  const zh = getLang() === 'zh';
  return (
    <>
      <a className={className} style={{ textDecoration: 'none' }} href={`https://github.com/will21133/${app}`} target="_blank" rel="noopener" title={zh ? '免费开源。觉得有用，可以在 GitHub 点个星' : 'Free and open source. If it helps you, a star on GitHub helps others find it'}>
        <Star size={size} /> GitHub
      </a>
      <a className={className} style={{ textDecoration: 'none' }} href={`https://will21133.github.io${zh ? '/zh' : ''}/${app}/#get`} title={zh ? '可以离线用，项目保存成文件，AI 助手也能操作' : 'Works offline, keeps projects as files, and AI assistants can use it'}>
        <Download size={size} /> {zh ? '下载桌面版' : 'Get the desktop app'}
      </a>
    </>
  );
}
