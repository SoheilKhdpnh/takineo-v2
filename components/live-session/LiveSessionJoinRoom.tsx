"use client";

import {
  ConnectionQuality,
  Room,
  RoomEvent,
  Track,
  type Participant,
  type RemoteTrack,
} from "livekit-client";
import {
  useTranslations,
} from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  liveSessionJoinErrorMessageKey,
} from "@/components/live-session/join-errors";
import {
  SessionInCall,
} from "@/components/live-session/SessionInCall";
import {
  SessionLobby,
} from "@/components/live-session/SessionLobby";
import {
  SessionWrapUp,
} from "@/components/live-session/SessionWrapUp";
import {
  createLiveSessionRoom,
  liveSessionConnectOptions,
} from "@/components/live-session/live-session-room";
import {
  SESSION_CHAT_MAX_BYTES,
  SESSION_CHAT_TOPIC,
  appendChatMessage,
  normalizeIncomingChatText,
  type SessionChatMessage,
} from "@/components/live-session/session-chat-model";
import {
  clearJoinAttemptId,
  isStrugglingQuality,
  parseJoinSuccess,
  readOrCreateJoinAttemptId,
  wrapUpReasonForDisconnect,
  type ConnectionQualityLevel,
  type SessionJoinContext,
  type WrapUpReason,
} from "@/components/live-session/session-join-model";
import {
  useMediaPreview,
} from "@/components/live-session/use-media-preview";
import {
  WhiteboardHub,
} from "@/components/live-session/whiteboard/whiteboard-hub";
import {
  BrowserSessionRecorder,
  sessionRecordingFileName,
  uploadSessionMicrophone,
} from "@/components/live-session/session-recording";
import {
  SESSION_EXTENSION_TOPIC,
  extensionEndAt,
  parseSessionExtensionDecision,
  type SessionExtensionDecision,
  type SessionExtensionMinutes,
} from "@/components/live-session/session-extension-model";
import {
  useRouter,
} from "@/i18n/navigation";

type JoinPhase =
  | "lobby"
  | "connecting"
  | "in-session"
  | "wrap-up"
  | "denied"
  | "error";

function mapConnectionQuality(
  quality: ConnectionQuality,
): ConnectionQualityLevel {
  switch (quality) {
    case ConnectionQuality.Excellent:
      return "excellent";
    case ConnectionQuality.Good:
      return "good";
    case ConnectionQuality.Poor:
      return "poor";
    case ConnectionQuality.Lost:
      return "lost";
    default:
      return "unknown";
  }
}

function initialPhase(
  status: SessionJoinContext["status"],
): JoinPhase {
  if (status === "CANCELLED" || status === "COMPLETED") {
    return "wrap-up";
  }

  return "lobby";
}

function initialWrapReason(
  status: SessionJoinContext["status"],
): WrapUpReason {
  if (status === "CANCELLED") {
    return "cancelled";
  }

  return "completed";
}

export function LiveSessionJoinRoom({
  brand,
  context,
}: {
  brand: string;
  context: SessionJoinContext;
}) {
  const t = useTranslations("LiveSessionJoin");
  const {
    push,
    refresh,
  } = useRouter();
  const roomRef = useRef<Room | null>(null);
  const remoteAudioRef = useRef<HTMLDivElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const leavingRef = useRef(false);
  const videoEnabledRef = useRef(false);
  const [phase, setPhase] = useState<JoinPhase>(() =>
    initialPhase(context.status),
  );
  const [wrapReason, setWrapReason] = useState<WrapUpReason>(() =>
    initialWrapReason(context.status),
  );
  const [errorKey, setErrorKey] = useState<
    | ReturnType<typeof liveSessionJoinErrorMessageKey>
    | "errors.invalidResponse"
    | "errors.network"
    | "errors.mediaConnect"
  >("errors.generic");
  const [muted, setMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [videoDegraded, setVideoDegraded] = useState(false);
  const [remotePresent, setRemotePresent] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);
  const [quality, setQuality] = useState<ConnectionQualityLevel>("unknown");
  const [reconnecting, setReconnecting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [chatMessages, setChatMessages] = useState<SessionChatMessage[]>([]);
  const [remoteChatTotal, setRemoteChatTotal] = useState(0);
  const [whiteboardHub] = useState(
    () => new WhiteboardHub(context.viewerRole),
  );
  const [extensionMinutes, setExtensionMinutes] =
    useState<SessionExtensionMinutes | null>(null);
  const [bookedTimeElapsed, setBookedTimeElapsed] = useState(false);
  const extensionRef = useRef<SessionExtensionMinutes | null>(null);
  const recorderRef = useRef<BrowserSessionRecorder | null>(null);
  const microphoneUploadRef = useRef<BrowserSessionRecorder | null>(null);
  const microphoneStartedAtRef = useRef<number | null>(null);
  const [recordingUpload, setRecordingUpload] = useState<
    "sending" | "sent" | "failed" | null
  >(null);
  const [recording, setRecording] = useState<{
    url: string;
    fileName: string;
  } | null>(null);
  const [recordingLocally, setRecordingLocally] = useState(false);
  const [micBlocked, setMicBlocked] = useState(false);
  const effectiveEndAt = extensionMinutes
    ? extensionEndAt(context.endAt, extensionMinutes)
    : context.endAt;

  useEffect(() => {
    videoEnabledRef.current = videoEnabled;
  }, [videoEnabled]);

  const lobbyActive = phase === "lobby" || phase === "connecting" || phase === "error" || phase === "denied";
  const media = useMediaPreview({
    active: lobbyActive,
    videoEnabled,
  });

  useEffect(() => {
    if (!lobbyActive) {
      return;
    }

    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 5000);

    return () => {
      window.clearInterval(timer);
    };
  }, [lobbyActive]);

  useEffect(() => {
    return () => {
      const room = roomRef.current;
      roomRef.current = null;
      void room?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (phase !== "in-session") {
      return;
    }

    const room = roomRef.current;

    if (!room) {
      return;
    }

    for (const participant of room.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        if (publication.track?.kind === Track.Kind.Video) {
          const element = remoteVideoRef.current;
          if (element) {
            publication.track.attach(element);
          }
        }
      }
    }

    const camera = room.localParticipant.getTrackPublication(Track.Source.Camera);
    if (camera?.track && localVideoRef.current) {
      camera.track.attach(localVideoRef.current);
    }
  }, [phase]);

  const finishSession = useCallback((reason: WrapUpReason) => {
    leavingRef.current = true;
    const room = roomRef.current;
    roomRef.current = null;
    void room?.disconnect();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    const microphoneUpload = microphoneUploadRef.current;
    microphoneUploadRef.current = null;
    const microphoneStartedAt = microphoneStartedAtRef.current;
    microphoneStartedAtRef.current = null;
    setRecordingLocally(false);

    if (microphoneUpload) {
      setRecordingUpload("sending");
      void microphoneUpload.stop().then((captured) => {
        if (!captured) {
          setRecordingUpload("failed");
          return;
        }

        const durationMs = Math.max(
          1,
          Date.now() - (microphoneStartedAt ?? Date.now()),
        );

        void uploadSessionMicrophone({
          sessionId: context.sessionId,
          blob: captured.blob,
          mimeType: captured.mimeType,
          durationMs,
        }).then((result) => {
          setRecordingUpload(result);
        });
      });
    }

    if (recorder) {
      void recorder.stop().then((captured) => {
        if (!captured) {
          return;
        }

        const url = URL.createObjectURL(captured.blob);
        setRecording((current) => {
          if (current) {
            URL.revokeObjectURL(current.url);
          }

          return {
            url,
            fileName: sessionRecordingFileName(
              context.sessionId,
              context.viewerRole,
              captured.mimeType,
            ),
          };
        });
      });
    }
    setWrapReason(reason);
    setPhase("wrap-up");
    setRemotePresent(false);
    setLocalSpeaking(false);
    setRemoteSpeaking(false);
    setReconnecting(false);
  }, [context.sessionId, context.viewerRole]);

  async function applyVideoState(
    room: Room,
    enabled: boolean,
  ) {
    if (!enabled) {
      await room.localParticipant.setCameraEnabled(false);
      return;
    }

    if (media.videoDeviceId) {
      await room.switchActiveDevice("videoinput", media.videoDeviceId);
    }

    const publication = await room.localParticipant.setCameraEnabled(true);
    const track = publication?.track;
    const element = localVideoRef.current;

    if (track && element) {
      track.attach(element);
    }
  }

  async function connectToRoom(
    url: string,
    credential: string,
  ) {
    const previous = roomRef.current;
    roomRef.current = null;
    await previous?.disconnect();

    const room = createLiveSessionRoom();
    roomRef.current = room;
    leavingRef.current = false;

    const rememberAudio = (track: {
      kind: Track.Kind;
      mediaStreamTrack: MediaStreamTrack;
    }) => {
      if (track.kind !== Track.Kind.Audio) {
        return;
      }

      if (!recorderRef.current) {
        const recorder = new BrowserSessionRecorder();

        if (!recorder.start()) {
          return;
        }

        recorderRef.current = recorder;
        setRecordingLocally(true);
      }

      recorderRef.current.addTrack(track.mediaStreamTrack);
    };

    const attachTrack = (track: RemoteTrack) => {
      rememberAudio(track);

      if (track.kind === Track.Kind.Audio) {
        const host = remoteAudioRef.current;

        if (!host) {
          return;
        }

        const element = track.attach();
        element.autoplay = true;
        host.appendChild(element);
        return;
      }

      if (track.kind === Track.Kind.Video) {
        const element = remoteVideoRef.current;

        if (element) {
          track.attach(element);
        }
      }
    };

    room.on(RoomEvent.TrackSubscribed, (track) => {
      attachTrack(track);
    });

    room.registerTextStreamHandler(SESSION_CHAT_TOPIC, async (reader) => {
      if (
        reader.info.size !== undefined &&
        reader.info.size > SESSION_CHAT_MAX_BYTES
      ) {
        return;
      }

      let text: string | null = null;

      try {
        text = normalizeIncomingChatText(await reader.readAll());
      } catch {
        return;
      }

      if (!text) {
        return;
      }

      const received: SessionChatMessage = {
        id: reader.info.id,
        author: "remote",
        text,
        sentAt: Date.now(),
      };
      setChatMessages((current) => appendChatMessage(current, received));
      setRemoteChatTotal((current) => current + 1);
    });

    room.on(RoomEvent.ParticipantConnected, () => {
      setRemotePresent(room.remoteParticipants.size > 0);
    });

    room.on(RoomEvent.ParticipantDisconnected, () => {
      setRemotePresent(room.remoteParticipants.size > 0);
      setRemoteSpeaking(false);
    });

    room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
      const speakingIds = new Set(
        speakers.map((speaker) => speaker.identity),
      );
      setLocalSpeaking(speakingIds.has(room.localParticipant.identity));
      const remote = [...room.remoteParticipants.values()][0];
      setRemoteSpeaking(
        remote ? speakingIds.has(remote.identity) : false,
      );
    });

    room.on(
      RoomEvent.ConnectionQualityChanged,
      (nextQuality, participant) => {
        if (participant !== room.localParticipant) {
          return;
        }

        const mapped = mapConnectionQuality(nextQuality);
        setQuality(mapped);
        const struggling = isStrugglingQuality(mapped);
        setReconnecting(struggling);
        setVideoDegraded(struggling);

        if (struggling && videoEnabledRef.current) {
          void room.localParticipant.setCameraEnabled(false);
        } else if (!struggling && videoEnabledRef.current) {
          void applyVideoState(room, true);
        }
      },
    );

    room.on(RoomEvent.Disconnected, () => {
      if (leavingRef.current) {
        return;
      }

      const extensionMs = (extensionRef.current ?? 0) * 60_000;
      const openUntil =
        new Date(context.endAt).getTime() + extensionMs;
      finishSession(
        Date.now() < openUntil ? "disconnected" : "time",
      );
    });

    room.registerTextStreamHandler(SESSION_EXTENSION_TOPIC, async (reader) => {
      if (context.viewerRole !== "STUDENT") {
        return;
      }

      let decision: SessionExtensionDecision | null = null;

      try {
        decision = parseSessionExtensionDecision(await reader.readAll());
      } catch {
        return;
      }

      if (!decision) {
        return;
      }

      if (decision === "end") {
        finishSession("time");
        return;
      }

      extensionRef.current = decision;
      setExtensionMinutes(decision);
      setBookedTimeElapsed(true);
    });

    whiteboardHub.attach(room);

    setPhase("connecting");
    await room.connect(url, credential, liveSessionConnectOptions);
    void whiteboardHub.announceJoin();

    try {
      if (media.audioDeviceId) {
        await room.switchActiveDevice("audioinput", media.audioDeviceId);
      }
      await room.localParticipant.setMicrophoneEnabled(true);
      setMuted(false);
      setMicBlocked(false);
      const microphone = room.localParticipant.getTrackPublication(
        Track.Source.Microphone,
      );

      if (microphone?.track) {
        rememberAudio(microphone.track);
        const uploadRecorder = new BrowserSessionRecorder();

        if (uploadRecorder.start()) {
          uploadRecorder.addTrack(microphone.track.mediaStreamTrack);
          microphoneUploadRef.current = uploadRecorder;
          microphoneStartedAtRef.current = Date.now();
        }
      }
    } catch {
      setMuted(true);
      setMicBlocked(true);
    }

    if (videoEnabledRef.current) {
      try {
        await applyVideoState(room, true);
        setVideoDegraded(false);
      } catch {
        setVideoEnabled(false);
      }
    }

    for (const participant of room.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        if (publication.track) {
          attachTrack(publication.track);
        }
      }
    }

    setRemotePresent(room.remoteParticipants.size > 0);
    setQuality(
      mapConnectionQuality(room.localParticipant.connectionQuality),
    );
    setPhase("in-session");
  }

  async function handleJoin() {
    if (phase === "connecting") {
      return;
    }

    setErrorKey("errors.generic");
    setPhase("connecting");
    media.stopPreview();
    let authorized = false;

    try {
      const response = await fetch(
        `/api/sessions/${encodeURIComponent(context.sessionId)}/join`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            clientJoinAttemptId: readOrCreateJoinAttemptId(context.sessionId),
          }),
        },
      );

      if (response.status === 401) {
        push("/sign-in");
        refresh();
        return;
      }

      let body: unknown = null;

      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        const errorCode =
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : undefined;

        if (
          errorCode === "JOIN_WINDOW_CLOSED" ||
          errorCode === "SESSION_NOT_JOINABLE"
        ) {
          finishSession(
            errorCode === "JOIN_WINDOW_CLOSED"
              ? "windowClosed"
              : context.status === "CANCELLED"
                ? "cancelled"
                : "completed",
          );
          return;
        }

        const denied =
          errorCode === "JOIN_NOT_PARTICIPANT" ||
          errorCode === "JOIN_WINDOW_NOT_OPEN" ||
          errorCode === "ACCOUNT_INACTIVE";

        setErrorKey(liveSessionJoinErrorMessageKey(errorCode));
        setPhase(denied ? "denied" : "error");
        return;
      }

      const joined = parseJoinSuccess(body);

      if (!joined) {
        setErrorKey("errors.invalidResponse");
        setPhase("error");
        return;
      }

      authorized = true;
      await connectToRoom(joined.url, joined.credential);
    } catch {
      const room = roomRef.current;
      roomRef.current = null;
      void room?.disconnect();

      if (authorized) {
        clearJoinAttemptId(context.sessionId);
        setErrorKey("errors.mediaConnect");
      } else {
        setErrorKey("errors.network");
      }
      setPhase("error");
    }
  }

  async function handleToggleMute() {
    const room = roomRef.current;

    if (!room) {
      return;
    }

    const nextMuted = !muted;

    try {
      await room.localParticipant.setMicrophoneEnabled(!nextMuted);
      setMuted(nextMuted);
      setMicBlocked(false);
    } catch {
      setMuted(true);
      setMicBlocked(true);
    }
  }

  async function handleToggleVideo() {
    const room = roomRef.current;
    const next = !videoEnabled;
    setVideoEnabled(next);

    if (!room || phase !== "in-session") {
      return;
    }

    if (!next) {
      setVideoDegraded(false);
      await room.localParticipant.setCameraEnabled(false);
      return;
    }

    if (isStrugglingQuality(quality)) {
      setVideoDegraded(true);
      return;
    }

    try {
      await applyVideoState(room, true);
      setVideoDegraded(false);
    } catch {
      setVideoEnabled(false);
    }
  }

  async function handleExtensionDecision(decision: SessionExtensionDecision) {
    if (context.viewerRole !== "TEACHER" || extensionRef.current !== null) {
      return;
    }

    const room = roomRef.current;

    if (room) {
      try {
        await room.localParticipant.sendText(JSON.stringify({ decision }), {
          topic: SESSION_EXTENSION_TOPIC,
        });
      } catch {
        // The teacher's own screen still follows the choice.
      }
    }

    if (decision === "end") {
      finishSession("time");
      return;
    }

    extensionRef.current = decision;
    setExtensionMinutes(decision);
  }

  async function handleSendChat(text: string): Promise<boolean> {
    const room = roomRef.current;

    if (!room) {
      return false;
    }

    try {
      const info = await room.localParticipant.sendText(text, {
        topic: SESSION_CHAT_TOPIC,
      });
      const sent: SessionChatMessage = {
        id: info.id,
        author: "self",
        text,
        sentAt: Date.now(),
      };
      setChatMessages((current) => appendChatMessage(current, sent));
      return true;
    } catch {
      return false;
    }
  }

  async function handleSubmitReview(input: {
    rating: number;
    comment: string;
  }) {
    try {
      const response = await fetch(
        `/api/sessions/${encodeURIComponent(context.sessionId)}/review`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            rating: input.rating,
            comment: input.comment.trim() || undefined,
          }),
        },
      );

      if (response.status === 409) {
        const body: unknown = await response.json().catch(() => null);
        if (
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          body.error === "SESSION_REVIEW_ALREADY_SUBMITTED"
        ) {
          return "already";
        }
      }

      if (!response.ok) {
        return "error";
      }

      return "ok";
    } catch {
      return "error";
    }
  }

  const waitingToStart = now < new Date(context.startAt).getTime();
  const showLobby =
    phase === "lobby" ||
    phase === "connecting" ||
    phase === "denied" ||
    phase === "error";

  const audioHost = <div ref={remoteAudioRef} className="sr-only" />;

  if (phase === "wrap-up") {
    return (
      <>
        {audioHost}
        <SessionWrapUp
          brand={brand}
          sessionId={context.sessionId}
          viewerRole={context.viewerRole}
          counterpartName={context.counterparty.name}
          reason={wrapReason}
          onSubmitReview={handleSubmitReview}
          onRejoin={() => {
            void handleJoin();
          }}
          recording={recording}
          recordingUpload={recordingUpload}
        />
      </>
    );
  }

  if (phase === "in-session") {
    return (
      <>
        {audioHost}
        <SessionInCall
          selfName={context.selfName}
          selfImage={context.selfImage}
          counterpartName={context.counterparty.name}
          counterpartImage={context.counterparty.image}
          remotePresent={remotePresent}
          localSpeaking={localSpeaking}
          remoteSpeaking={remoteSpeaking}
          quality={quality}
          reconnecting={reconnecting}
          muted={muted}
          videoEnabled={videoEnabled}
          videoDegraded={videoDegraded}
          endAt={effectiveEndAt}
          extensionPrompt={
            bookedTimeElapsed && extensionMinutes === null
              ? context.viewerRole === "TEACHER"
                ? "teacher"
                : "student"
              : null
          }
          onExtensionDecision={(decision) => {
            void handleExtensionDecision(decision);
          }}
          localVideoRef={localVideoRef}
          remoteVideoRef={remoteVideoRef}
          onToggleMute={() => {
            void handleToggleMute();
          }}
          onToggleVideo={() => {
            void handleToggleVideo();
          }}
          onLeave={() => {
            finishSession("leave");
          }}
          onElapsed={() => {
            if (extensionRef.current === null) {
              setBookedTimeElapsed(true);
              return;
            }

            finishSession("time");
          }}
          chatMessages={chatMessages}
          remoteChatTotal={remoteChatTotal}
          onSendChat={handleSendChat}
          whiteboardHub={whiteboardHub}
          viewerRole={context.viewerRole}
          recordingLocally={recordingLocally}
          micBlocked={micBlocked}
        />
      </>
    );
  }

  if (showLobby) {
    return (
      <>
        {audioHost}
        <SessionLobby
          brand={brand}
          counterpartName={context.counterparty.name}
          counterpartImage={context.counterparty.image}
          startAt={context.startAt}
          endAt={context.endAt}
          waitingToStart={waitingToStart && phase !== "denied"}
          errorMessage={
            phase === "denied" || phase === "error" ? t(errorKey) : null
          }
          busy={phase === "connecting"}
          videoEnabled={videoEnabled}
          onVideoEnabledChange={setVideoEnabled}
          audioInputs={media.audioInputs}
          videoInputs={media.videoInputs}
          audioDeviceId={media.audioDeviceId}
          videoDeviceId={media.videoDeviceId}
          onAudioDeviceIdChange={media.setAudioDeviceId}
          onVideoDeviceIdChange={media.setVideoDeviceId}
          micPermission={media.permission}
          meterFillRef={media.meterFillRef}
          previewStream={media.previewStream}
          onJoin={() => {
            void handleJoin();
          }}
        />
      </>
    );
  }

  return audioHost;
}
