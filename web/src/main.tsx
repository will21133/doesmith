import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { getLang } from './i18n.ts';
import './styles.css';

document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en';
createRoot(document.getElementById('root')!).render(<App />);
