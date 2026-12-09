import {
  selectRunnableDetailIds,
  shouldRetryItem,
  summarizeJob,
} from './miaoshou-publish-job.service';

/**
 * 断点续传的判定逻辑是这套功能里最危险的部分：
 * 判错了就会重复发布商品（妙手侧重复建品），或者漏发。
 * 所以把判定抽成纯函数，用固定输入把边界钉死。
 */
describe('shouldRetryItem', () => {
  it('success 绝不重试 —— 这是唯一会造成重复商品的路径', () => {
    expect(shouldRetryItem('success')).toBe(false);
    expect(shouldRetryItem('SUCCESS')).toBe(false);
  });

  it('pending / fail / unknown 可以重试', () => {
    expect(shouldRetryItem('pending')).toBe(true);
    expect(shouldRetryItem('fail')).toBe(true);
    expect(shouldRetryItem('unknown')).toBe(true);
  });

  it('未知状态不重试（拿不准就别发，宁可让人去看）', () => {
    expect(shouldRetryItem('cancelled')).toBe(false);
    expect(shouldRetryItem('')).toBe(false);
    expect(shouldRetryItem('whatever')).toBe(false);
  });
});

describe('selectRunnableDetailIds', () => {
  const items = [
    { detailId: 1, status: 'success' },
    { detailId: 2, status: 'fail' },
    { detailId: 3, status: 'pending' },
    { detailId: 4, status: 'unknown' },
  ];

  it('续传模式跳过已成功的，只挑失败/未确定/未开始', () => {
    expect(selectRunnableDetailIds(items, true)).toEqual([2, 3, 4]);
  });

  it('首次执行也绝不会把 success 再发一遍', () => {
    // 即使调用方传 false，success 仍被排除
    expect(selectRunnableDetailIds(items, false)).toEqual([2, 3, 4]);
  });

  it('重复 detailId 只保留一次，避免同一次执行里发两遍', () => {
    const duplicated = [
      { detailId: 7, status: 'pending' },
      { detailId: 7, status: 'pending' },
      { detailId: 8, status: 'pending' },
    ];
    expect(selectRunnableDetailIds(duplicated, false)).toEqual([7, 8]);
  });

  it('空列表返回空，不会报错', () => {
    expect(selectRunnableDetailIds([], true)).toEqual([]);
  });

  it('全部成功时没有可发的', () => {
    expect(
      selectRunnableDetailIds(
        [
          { detailId: 1, status: 'success' },
          { detailId: 2, status: 'success' },
        ],
        true,
      ),
    ).toEqual([]);
  });
});

describe('summarizeJob', () => {
  it('全部成功 → succeeded', () => {
    const result = summarizeJob([
      { status: 'success' },
      { status: 'success' },
    ]);
    expect(result).toMatchObject({
      totalItems: 2,
      succeededItems: 2,
      failedItems: 0,
      status: 'succeeded',
    });
  });

  it('全失败 → failed', () => {
    const result = summarizeJob([{ status: 'fail' }, { status: 'fail' }]);
    expect(result).toMatchObject({ succeededItems: 0, failedItems: 2, status: 'failed' });
  });

  it('部分成功 → partial（含未回写的情况）', () => {
    const result = summarizeJob([
      { status: 'success' },
      { status: 'fail' },
      { status: 'unknown' },
    ]);
    expect(result).toMatchObject({
      totalItems: 3,
      succeededItems: 1,
      failedItems: 1,
      unknownItems: 1,
      status: 'partial',
    });
  });

  it('还有 pending 时不能报成 succeeded', () => {
    const result = summarizeJob([
      { status: 'success' },
      { status: 'pending' },
    ]);
    expect(result.status).not.toBe('succeeded');
    expect(result.status).toBe('partial');
  });
});
