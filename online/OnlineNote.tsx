// Takes the place of the update note in the online version: where the work is kept, and that there is a program too.
import { getLang, useLang } from '../web/src/i18n.ts';

export function UpdateNote({ app }: { app: string }) {
  useLang();
  const zh = getLang() === 'zh';
  const kept = (globalThis as any).__kept !== false;
  return (
    <span className="online-note">
      {app} {zh ? '网页版' : 'online'} · {kept ? (zh ? '项目只存在这个浏览器里，不会上传。重要的请导出留一份。' : 'Projects stay in this browser and are not uploaded. Export what matters to you.') : zh ? '这个浏览器不给存储空间，关掉页面后项目就没有了，请先导出。' : 'This browser gives no storage: export your work before you close the page.'}
    </span>
  );
}
