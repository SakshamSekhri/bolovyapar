"""Opt-in, per-speaker call captions; no audio or transcript persistence."""

import asyncio
import logging
import time
from contextlib import suppress

from dotenv import load_dotenv
from livekit import agents, rtc
from livekit.agents import AgentServer, AutoSubscribe
from livekit.agents.stt import SpeechEventType
from livekit.plugins import groq, silero

load_dotenv(".env.local")
log = logging.getLogger("bolovyapar.captions")
server = AgentServer(num_idle_processes=1)
TOPIC = "bolovyapar.captions"


@server.rtc_session(agent_name="bolovyapar-captions")
async def captions(ctx: agents.JobContext):
    tasks: set[asyncio.Task] = set()
    vad = silero.VAD.load()

    async def transcribe(track: rtc.RemoteTrack, speaker: str):
        recognizer = groq.STT(
            model="whisper-large-v3-turbo",
            language="hi",
            prompt="Hindi and Hinglish wholesale order conversation. Products, quantities, kg, g, L, prices in rupees.",
        )
        stream = agents.stt.StreamAdapter(stt=recognizer, vad=vad).stream()
        audio = rtc.AudioStream(track)
        last_caption = ""
        last_caption_at = 0.0

        async def publish():
            nonlocal last_caption, last_caption_at
            async for event in stream:
                if event.type != SpeechEventType.FINAL_TRANSCRIPT or not event.alternatives:
                    continue
                transcript = event.alternatives[0].text.strip()
                now = time.monotonic()
                if transcript and not (transcript == last_caption and now - last_caption_at < 10):
                    last_caption, last_caption_at = transcript, now
                    await ctx.room.local_participant.send_text(
                        transcript,
                        topic=TOPIC,
                        attributes={"speaker_name": speaker, "final": "true"},
                    )

        writer = asyncio.create_task(publish())
        try:
            async for frame in audio:
                stream.push_frame(frame.frame)
            stream.end_input()
            await writer
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Caption track failed for speaker %s", speaker)
        finally:
            with suppress(Exception):
                await stream.aclose()
            writer.cancel()
            with suppress(asyncio.CancelledError):
                await writer

    @ctx.room.on("track_subscribed")
    def track_subscribed(track: rtc.RemoteTrack, _publication, participant: rtc.RemoteParticipant):
        if track.kind != rtc.TrackKind.KIND_AUDIO:
            return
        task = asyncio.create_task(transcribe(track, participant.name or "Speaker"))
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    try:
        await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)
        await asyncio.Future()
    finally:
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)


if __name__ == "__main__":
    agents.cli.run_app(server)
