import * as Bluebird from "bluebird";

export type ProblemSeverity = "warning" | "error";

export interface ITestResult {
  description: {
    short: string;
    long?: string;
  };
  severity: ProblemSeverity;
  automaticFix?: () => Bluebird<void>;
}
