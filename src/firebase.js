import { initializeApp } from 'firebase/app';
import { getDatabase } from 'firebase/database';

// Paste your Firebase config object below:
const firebaseConfig = {
  apiKey: "AIzaSyAZewMWN6AdOYWWDq7E3eMaYF9-0tspQ",
  authDomain: "netrader-live.firebaseapp.com",
  databaseURL: "https://netrader-live-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "netrader-live",
  storageBucket: "netrader-live.firebasestorage.app",
  messagingSenderId: "996375408631",
  appId: "1:996375408631:web:d31744cbeb657bc67488f2"
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.databaseURL &&
  !firebaseConfig.databaseURL.includes('PASTE_YOUR_DATABASE_URL_HERE') &&
  /^https?:\/\//.test(firebaseConfig.databaseURL)
);

let db = null;

if (isFirebaseConfigured) {
  const app = initializeApp(firebaseConfig);
  db = getDatabase(app);
}

export { db };
