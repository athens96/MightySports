"""Bounded local adapter for a user-selected video-only browser share.

No source URL, cookies, disk video, or audio. Capture time is independent of
inference speed. Missing time slots are explicit gaps, never repeated images.
"""

from __future__ import annotations

import threading
import time
from collections import deque
from io import BytesIO

import cv2 as cv
import numpy as np
from PIL import Image

MAX_SECONDS = 8 * 3600
MAX_BYTES = 2 * 1024**2


class ScreenFeed:
    def __init__(self, width, height, fps, *, clock=time.monotonic, timeout=45):
        if not (type(width) is int and type(height) is int and 96 <= width <= 1280 and 96 <= height <= 800):
            raise ValueError("공유 영상 크기를 확인하세요. 최대 1280×800입니다.")
        self.size = width, height
        self.fps = fps
        self.info = {
            "width": width,
            "height": height,
            "sampleWidth": width,
            "sampleHeight": height,
            "duration": MAX_SECONDS,
            "codec": "screen",
            "source": "screen",
        }
        self.clock = clock
        self.timeout = timeout
        self.start = self.last = clock()
        self.queue = deque(maxlen=2 * fps)
        self.lock = threading.Condition()
        self.index = -1
        self.closed = self.expired = self.paused = False
        self.lost = 0
        self.sent = 0
        self.load_level = 0

    def __enter__(self):
        return self

    def __exit__(self, *unused):
        with self.lock:
            self.queue.clear()
            self.closed = True
            self.lock.notify_all()

    def _tick(self, index):
        if type(index) is not int or not (0 <= index < MAX_SECONDS * self.fps):
            raise ValueError("화면 표본 시각이 8시간 범위를 벗어났습니다.")
        if index > (self.clock() - self.start + 15) * self.fps:
            raise ValueError("공유를 시작한 시각과 전송된 시각이 맞지 않습니다.")

    def push(self, index, payload):
        self._tick(index)
        if not 0 < len(payload) <= MAX_BYTES:
            raise ValueError("공유 화면의 표본 한 장은 2MB 이내여야 합니다.")
        try:
            with Image.open(BytesIO(payload), formats=["JPEG"]) as image:
                if image.size != self.size:
                    raise ValueError("공유 화면의 크기가 바뀌었습니다.")
                image.verify()
        except (OSError, Image.DecompressionBombError) as exc:
            raise ValueError("공유 영상 표본을 읽을 수 없습니다.") from exc
        with self.lock:
            if self.closed:
                raise ValueError("이미 공유가 종료됐습니다.")
            if index <= self.index or self.paused:
                return False
            self.last = self.clock()
            self.index = index
            self.sent += 1
            self.queue.append((index, payload))
            self.lock.notify_all()
            return True

    def heartbeat(self):
        with self.lock:
            if self.closed:
                raise ValueError("이미 공유가 종료됐습니다.")
            self.last = self.clock()
            self.lock.notify_all()

    def signal(self, command, until=None):
        with self.lock:
            if self.closed:
                raise ValueError("이미 공유가 종료됐습니다.")
            if command == "stop":
                if until is not None:
                    self._tick(until)
                    if self.index >= 0:
                        self.index = max(self.index, until)
                self.closed = True
            else:
                self.paused = command == "pause"
            self.last = self.clock()
            self.lock.notify_all()

    def _pop(self):
        with self.lock:
            while not self.queue and not self.closed:
                now = self.clock()
                left = min(self.timeout - (now - self.last), MAX_SECONDS - (now - self.start))
                if left <= 0:
                    self.closed = self.expired = True
                    break
                self.lock.wait(left)
            return self.queue.popleft() if self.queue else None

    def __iter__(self):
        index = 0
        while True:
            item = self._pop()
            end = item[0] if item else self.index + 1
            while index < end:
                self.lost += 1
                yield round(index / self.fps, 4), None
                index += 1
            if not item:
                break
            try:
                with Image.open(BytesIO(item[1]), formats=["JPEG"]) as image:
                    bgr = cv.cvtColor(np.asarray(image.convert("RGB")), cv.COLOR_RGB2BGR)
            except OSError:
                # An interrupted last JPEG has no evidentiary value.
                self.lost += 1
                bgr = None
            yield round(index / self.fps, 4), bgr
            index += 1

    def pressure(self):
        """Time needed to clear the pictures in hand at the requested rate.

        Input time includes intentional pauses and missing video. Neither
        increases this count. Use lower thresholds on the way down to avoid
        continually turning auxiliary networks back on at the queue edge.
        """
        with self.lock:
            backlog = len(self.queue) / self.fps
            if self.closed or self.paused or backlog < .3:
                self.load_level = 0
            elif backlog >= 1.25 or (self.load_level == 2 and backlog >= .67):
                self.load_level = 2
            elif self.load_level or backlog >= .75:
                self.load_level = 1
            return self.load_level

    def stats(self):
        return {"input": "screen", "submitted": self.sent, "gaps": self.lost, "timeout": self.expired}
