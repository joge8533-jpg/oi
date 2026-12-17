import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {VoxIntro} from './components/VoxIntro';
import {aplicarTema} from './lib/tema';
import './index.css';

aplicarTema();
createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <VoxIntro />
  </>,
);
