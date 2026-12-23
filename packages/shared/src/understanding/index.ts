/**
 * The rules that read a question, used by the API and, with no connection, by the
 * phone (`frontend/src/lib/offlineChat.ts`): one reader, so that both understand the
 * same words. Not part of the main index: the web app loads it only when needed.
 */
export * from './capabilities';
export * from './questionReading';
export * from './spokenNumbers';
export * from './timeExpressions';
export * from './vocabulary';
