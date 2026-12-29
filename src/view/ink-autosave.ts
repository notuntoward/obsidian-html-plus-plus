/** Both surfaces save completed gestures on an owner-window idle timer. */
export class InkAutosave {
	private timer: number | null = null;
	private timerWindow: Window | null = null;

	constructor(private readonly ownerWindow: () => Window | null, private readonly flush: () => Promise<boolean>) {}

	schedule(): void {
		this.cancel();
		const win = this.ownerWindow();
		if (!win) {
			void this.flush();
			return;
		}
		this.timerWindow = win;
		this.timer = win.setTimeout(() => {
			this.timer = null;
			this.timerWindow = null;
			void this.flush();
		}, 1600);
	}

	cancel(): void {
		if (this.timer !== null) this.timerWindow?.clearTimeout(this.timer);
		this.timer = null;
		this.timerWindow = null;
	}
}
