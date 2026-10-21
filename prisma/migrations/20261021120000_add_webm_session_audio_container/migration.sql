-- Browser microphones are recorded as WebM/Opus. This adds that container
-- to the existing audio-artifact enum. No existing rows change.
ALTER TYPE "SpeakingSessionAudioContainer" ADD VALUE IF NOT EXISTS 'WEBM';
