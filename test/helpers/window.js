import { Window, WebView } from 'bare-native';

const url = Bare.argv[Bare.argv.length - 1];
if (!url || !url.startsWith('http')) {
	console.error('a URL is required');
	Bare.exit(1);
}

const win = new Window(1200, 800);
const view = new WebView();
win.content(view);
view.loadURL(url);
win._native?.on?.('will-close', () => Bare.exit(0));

setInterval(() => {}, 60000);
