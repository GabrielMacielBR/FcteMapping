import {createRoot} from 'react-dom/client';
import '../styles/tokens.css';
import '../styles/campus.css';
import '../styles/chat.css';
import {CampusMapa} from './controle.ts';
import {App} from './App.tsx';
import {registrarServiceWorker} from '../shared/sw-registro.ts';

const controle = new CampusMapa();
createRoot(document.getElementById('raiz')!).render(<App ctl={controle} />);
registrarServiceWorker();
