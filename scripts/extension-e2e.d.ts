// State exposed to page.evaluate by the local AmWINS mock and the extension harness.
interface Window {
  __amwinsMock?: {
    steps: string[];
    saves: number;
    prevs?: number;
    reloads?: number;
    submitted: boolean;
  };
  __docScrolled?: number;
  __scripts?: { calls: number; kit: number };
  __e2eMarks?: Record<string, string>;
}
