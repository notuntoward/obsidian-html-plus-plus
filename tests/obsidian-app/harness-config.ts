export function shouldReportMainVaultChanges(env: NodeJS.ProcessEnv): boolean {
	return env.HPP_REPORT_MAIN_CHANGES === "1";
}
