export function readBuildMetadata(
  overrides?: Record<string, string | undefined>,
  git?: (...args: string[]) => string
): {
  APP_COMMIT_SHA: string
  APP_COMMIT_COUNT: string
  APP_BUILD_DATE: string
}
