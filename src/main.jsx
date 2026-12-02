import React from 'react'; import ReactDOM from 'react-dom/client'; import App from './App'; import './styles.css'; import {startupCheck} from './sync/storage/startupCheck';
if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(console.error));}
ReactDOM.createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);
// Read-only startup check (phase 7): logs and records the state; never writes, repairs or switches sources. Never rejects.
startupCheck.run();