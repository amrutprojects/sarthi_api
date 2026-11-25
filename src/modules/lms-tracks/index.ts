/*
 * Public API of the lms-tracks module (dynamic LMS, wave 9): the one list of technology tracks that import, registration,
 * centre allotment, templates and reports use.
 */
export {
  FIXED_TRACK_LIST,
  FIXED_TRACKS,
  LMS_TRACK_CODE_RE,
  TRACK_CODE_MAX,
  TrackList,
  trackListFromLms,
  trackKey,
  type LmsTrackRow,
  type TrackOption,
  type TrackSource,
} from './track-list';
export { trackListService, TrackListService, TRACKS_RETRY_MS, type TrackListSource } from './track-list.service';
