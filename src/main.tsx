import './lib/host'; // must run first: sets up window.overload
import { createRoot } from 'react-dom/client';
import App from './App';
import Overlay from './Overlay';
import { startTranslating } from './lib/i18n';
import './styles.css';

// The same bundle serves two windows: the app, and the transparent in-game overlay (index.html#overlay).
const overlay = location.hash === '#overlay';
if (overlay) document.documentElement.classList.add('overlay');
startTranslating();
createRoot(document.getElementById('root')!).render(overlay ? <Overlay /> : <App />);
