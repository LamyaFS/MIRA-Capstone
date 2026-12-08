import unittest

from pose_service.server import LatestMessage
from pose_service.sources import PoseFrame
from pose_service.visibility import JOINT_KEYS, VisibilityTracker

ALL = {i: (0.0, 0.0, 2.0) for i in range(5, 17)}


def feed(tracker, start, seconds, persons=1, joints=None, fps=30):
    n = int(seconds * fps)
    for k in range(n):
        tracker.observe(PoseFrame(t=start + k / fps, persons=persons, joints=ALL if joints is None else joints))
    return start + n / fps


class Visibility(unittest.TestCase):
    def test_names_follow_the_model_joint_order(self):
        self.assertEqual(JOINT_KEYS, ("left_shoulder", "right_shoulder", "left_elbow", "right_elbow", "left_wrist",
                                      "right_wrist", "left_hip", "right_hip", "left_knee", "right_knee",
                                      "left_ankle", "right_ankle"))

    def test_unknown_until_stable_then_visible(self):
        tracker = VisibilityTracker(wall_ms=lambda: 1000)
        self.assertIsNone(tracker.snapshot())
        t = feed(tracker, 0.0, 0.3)
        snap = tracker.snapshot()
        self.assertTrue(all(v is None for v in snap["joints"].values()))
        self.assertIsNone(snap["personsInView"])
        feed(tracker, t, 0.4)
        snap = tracker.snapshot()
        self.assertTrue(all(snap["joints"].values()))
        self.assertEqual((snap["personsInView"], snap["updatedMs"]), (1, 1000))
        self.assertEqual(set(snap), {"joints", "personsInView", "updatedMs"})

    def test_short_drops_do_not_flicker_but_lasting_ones_do(self):
        tracker = VisibilityTracker()
        t = feed(tracker, 0.0, 1.0)
        no_ankles = {i: p for i, p in ALL.items() if i not in (15, 16)}
        t = feed(tracker, t, 0.2, joints=no_ankles)
        t = feed(tracker, t, 0.2)
        self.assertTrue(tracker.snapshot()["joints"]["left_ankle"])
        feed(tracker, t, 0.7, joints=no_ankles)
        snap = tracker.snapshot()["joints"]
        self.assertEqual((snap["left_ankle"], snap["right_ankle"], snap["left_knee"]), (False, False, True))

    def test_two_people_hide_every_joint_and_are_counted(self):
        tracker = VisibilityTracker()
        feed(tracker, 0.0, 1.0, persons=2)
        snap = tracker.snapshot()
        self.assertEqual(snap["personsInView"], 2)
        self.assertFalse(any(snap["joints"].values()))

    def test_nobody(self):
        tracker = VisibilityTracker()
        feed(tracker, 0.0, 1.0, persons=0, joints={})
        snap = tracker.snapshot()
        self.assertEqual(snap["personsInView"], 0)
        self.assertFalse(any(snap["joints"].values()))

    def test_clock_going_back_starts_again(self):
        tracker = VisibilityTracker()
        feed(tracker, 10.0, 1.0)
        tracker.observe(PoseFrame(t=0.0, persons=1, joints=ALL))
        self.assertTrue(all(v is None for v in tracker.snapshot()["joints"].values()))

    def test_feed_message_carries_it_only_when_known(self):
        latest = LatestMessage()
        latest.set({"v": 1, "seq": 1})
        self.assertNotIn("jointVisibility", latest.get())
        latest.set_visibility({"joints": {}, "personsInView": 1, "updatedMs": 5})
        self.assertEqual(latest.get()["jointVisibility"]["personsInView"], 1)
