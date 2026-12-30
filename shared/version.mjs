// The installed Android app carries its own copy of the game, and replaces it by itself when the
// server has a newer one. Raise PROTOCOL whenever an older copy could no longer play properly on a
// newer server: changed physics, vehicle numbers, maps or messages. The app then insists on updating.
export const PROTOCOL = 2;

// Raise SHELL when the Android part itself has to change (mobile/android: icon, permissions, plugins).
// That needs a new APK: the app then shows a button to download it from APK_URL.
export const SHELL = 1;
export const APK_URL = 'https://github.com/Yuvraj-32/Wreckoning/releases/latest/download/Wreckoning.apk';
