export interface ShareResult {
  score: number;
  kills: number;
  completed: boolean;
  /** 到達した場所の名前。 */
  place: string;
  retries: number;
}

export const SHARE_HASHTAG = 'TraceEffect';

export function shareText(result: ShareResult): string {
  const score = result.score.toLocaleString('en-US');
  const outcome = result.completed ? 'TRACE EFFECTで、環の惑星を起こした！' : `TRACE EFFECTで、${result.place}まで飛んだ！`;
  // 途中からやり直すと残機だけ有利になる。回数を必ず書き、やり直さなかった飛行と見分けられるようにする。
  const retries = result.retries > 0 ? `やり直し${result.retries}回` : 'やり直しなし';
  return `${outcome}\nSCORE ${score} / 解いた夢 ${result.kills}\n${retries}`;
}

/** X（旧Twitter）の投稿画面をスコア入りの文面で開くURL。 */
export function xShareUrl(result: ShareResult, pageUrl: string): string {
  const params = new URLSearchParams({ text: shareText(result), url: pageUrl, hashtags: SHARE_HASHTAG });
  return `https://x.com/intent/tweet?${params.toString()}`;
}
