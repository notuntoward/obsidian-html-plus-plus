// Real-app matrices run pairwise by default: every pair of axis values still occurs,
// at half the launches. HPP_FULL_MATRIX=1 runs every combination.
export function inMatrix(variant: number, ...others: number[]): boolean {
	return process.env.HPP_FULL_MATRIX === "1" || others.reduce((sum, index) => sum + index, 0) % 2 === variant;
}
