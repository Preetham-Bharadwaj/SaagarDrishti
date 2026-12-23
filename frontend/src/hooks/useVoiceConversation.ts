'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { VoiceConversation, type VoicePorts } from '@/lib/voiceConversation';

const NOT_READY: VoicePorts = {
  send: () => Promise.resolve({ kind: 'failed' }),
  cancel: () => undefined,
  showEmergency: () => undefined,
  emergencyWords: () => '',
  showMap: () => undefined,
};

export interface VoiceTalking {
  conversation: VoiceConversation;
  /** A conversation is open, whatever it is doing. */
  talking: boolean;
  /** The page's own functions, set on every render. */
  ports: { current: VoicePorts };
}

/**
 * The page's one voice conversation (`voiceConversation.ts`). Nothing here opens the
 * microphone: only `conversation.start`, from a tap. It is closed when the page is hidden
 * or left.
 *
 * The page is drawn again only when a conversation begins or ends. The words as they are
 * heard are followed by `VoiceTalk` alone.
 */
export function useVoiceConversation(locale: string, online: boolean): VoiceTalking {
  const ports = useRef<VoicePorts>(NOT_READY);
  const [conversation] = useState(
    () =>
      new VoiceConversation(
        {
          send: (text) => ports.current.send(text),
          cancel: () => ports.current.cancel(),
          showEmergency: () => ports.current.showEmergency(),
          emergencyWords: (language, said) => ports.current.emergencyWords(language, said),
          showMap: () => ports.current.showMap(),
        },
        locale,
      ),
  );
  const talking = useSyncExternalStore(
    conversation.subscribe,
    conversation.isActive,
    conversation.isActive,
  );

  useEffect(() => conversation.setLocale(locale), [conversation, locale]);
  useEffect(() => conversation.setOnline(online), [conversation, online]);
  useEffect(() => {
    const hidden = (): void => {
      if (document.hidden) conversation.hide();
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', conversation.end);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', conversation.end);
      conversation.end();
    };
  }, [conversation]);

  return { conversation, talking, ports };
}
