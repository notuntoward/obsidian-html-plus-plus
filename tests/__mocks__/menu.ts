import { MockMenu } from "commons/testing/obsidian-mock";

export class Menu extends MockMenu {
	hidden = false;
	private hideCallback: (() => void) | null = null;

	onHide(callback: () => void): void {
		this.hideCallback = callback;
	}

	hide(): this {
		if (!this.hidden) {
			this.hidden = true;
			this.hideCallback?.();
		}
		return this;
	}
}
