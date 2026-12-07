export interface ImageDimensions {
  width?: unknown;
  height?: unknown;
  x?: unknown;
  y?: unknown;
}

export interface MediaSource extends ImageDimensions {
  url?: unknown;
  u?: unknown;
}

export interface RedditVideo extends ImageDimensions {
  hls?: unknown;
  hls_url?: unknown;
  dash?: unknown;
  dash_url?: unknown;
  fallback?: unknown;
  fallback_url?: unknown;
  poster?: unknown;
  hasAudio?: unknown;
  has_audio?: unknown;
  duration?: unknown;
  is_gif?: unknown;
}

export interface RedditMedia {
  reddit_video?: RedditVideo;
  oembed?: Record<string, unknown>;
}

export interface PostInput extends Record<string, unknown> {
  data?: PostInput;
  media?: RedditMedia | RTMediaItem[];
  secure_media?: RedditMedia;
  preview?: {
    images?: Array<{ source?: MediaSource; variants?: { gif?: unknown } }>;
    reddit_video_preview?: { is_gif?: unknown };
  };
  gallery_data?: { items?: Array<{ media_id?: unknown }> };
  media_metadata?: Record<string, { e?: string; m?: string; s?: MediaSource }>;
  _meta?: { edited_title?: unknown; was_deleted_later?: unknown; removal_type?: unknown };
}

export interface PostOptions {
  source?: RTNormalizedPost['source'];
}

export interface SearchItem {
  nodeType?: number;
  kind?: string;
  postType?: string;
  url?: string;
  domain?: string;
  title?: string;
  body?: string;
  selftext?: string;
  author?: string;
  subreddit?: string;
  flair?: string;
  link_flair_text?: string;
  isSelf?: boolean;
  is_self?: boolean;
  nsfw?: boolean;
  over_18?: boolean;
  over18?: boolean;
  spoiler?: boolean;
  created?: string | number;
  created_utc?: string | number;
}
