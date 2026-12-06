import { createRoot } from 'react-dom/client';
import { App } from '@/dashboard/App';

document.documentElement.classList.add('popup-root');
document.body.classList.add('popup-body');
createRoot(document.getElementById('root')!).render(<App isPopup />);
