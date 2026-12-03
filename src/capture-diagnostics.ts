export const CAPTURE_DIAGNOSTIC_PREFIX = "[HTML++ capture diagnostic] ";

export interface CaptureDiagnostic {
	time: string;
	captureId: string;
	stage: string;
	details: Record<string, unknown>;
}

const records: CaptureDiagnostic[] = [];

export function emitCaptureDiagnostic(stage: string, details: Record<string, unknown>): void {
	console.debug(CAPTURE_DIAGNOSTIC_PREFIX + JSON.stringify({ stage, details }));
}

export function recordCaptureDiagnostic(captureId: string, stage: string, details: Record<string, unknown>): void {
	const record = { time: new Date().toISOString(), captureId, stage, details };
	records.push(record);
	if (records.length > 100) records.shift();
	console.debug(CAPTURE_DIAGNOSTIC_PREFIX + JSON.stringify(record));
}

export function getCaptureDiagnostics(): CaptureDiagnostic[] {
	return records.slice();
}
