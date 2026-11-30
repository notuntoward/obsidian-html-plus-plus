declare module "single-file-cli/single-file-cli-api.js" {
	export interface SingleFileCaptureSession {
		capture: (urls: Array<string | [string, Record<string, unknown>]>) => Promise<void>;
		finish: () => Promise<void>;
	}

	export function initialize(options: Record<string, unknown>): Promise<SingleFileCaptureSession>;
	export function closeBrowser(): Promise<void>;
}
