-- ---------------------------------------------------------------------------
-- 009_chat_context
-- Structured memory for one conversation: the place, the time, the zones last
-- shown. Follow-up questions are resolved from this rather than by re-sending
-- the whole transcript to a language model.
--
-- Kept on the session row so it is readable by exactly whoever may read the
-- session, and is deleted with it. Never exposed by the API. The application
-- validates its shape on every read and treats anything unexpected as empty.
-- ---------------------------------------------------------------------------

ALTER TABLE chat_sessions
  ADD COLUMN context jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT chat_sessions_context_is_object CHECK (jsonb_typeof(context) = 'object');
