export function droppedFile(event: DragEvent) {
	event.preventDefault();
	return event.dataTransfer?.files?.[0] ?? null;
}

export function pastedFile(event: ClipboardEvent) {
	const held = event.clipboardData;
	if (!held) return null;
	const file =
		held.files?.[0] ??
		[...(held.items ?? [])].find((one) => one.type.startsWith('image/'))?.getAsFile();
	if (!file) return null;
	event.preventDefault();
	return file;
}

export async function squared(file: File, side = 128) {
	if (!file.type.startsWith('image/')) return '';
	const bitmap = await createImageBitmap(file);
	const edge = Math.min(bitmap.width, bitmap.height);
	const canvas = document.createElement('canvas');
	canvas.width = side;
	canvas.height = side;
	const paint = canvas.getContext('2d');
	if (!paint) return '';
	paint.drawImage(
		bitmap,
		(bitmap.width - edge) / 2,
		(bitmap.height - edge) / 2,
		edge,
		edge,
		0,
		0,
		side,
		side
	);
	return canvas.toDataURL('image/webp', 0.85);
}
