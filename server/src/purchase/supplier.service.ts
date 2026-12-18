import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Supplier } from './entities/supplier.entity';
import { Ali1688CollectedProduct } from '../channels/alibaba1688/entities/ali1688-collected-product.entity';
import { CreateSupplierDto, QuerySupplierDto, UpdateSupplierDto } from './dto/purchase.dto';

@Injectable()
export class SupplierService {
  constructor(
    @InjectRepository(Supplier)
    private readonly repo: Repository<Supplier>,
    @InjectRepository(Ali1688CollectedProduct)
    private readonly collected: Repository<Ali1688CollectedProduct>,
  ) {}

  async list(query: QuerySupplierDto) {
    const qb = this.repo.createQueryBuilder('s');
    if (query.keyword) {
      qb.andWhere('(s.name LIKE :kw OR s.contact LIKE :kw)', { kw: `%${query.keyword}%` });
    }
    if (query.isActive !== undefined) {
      qb.andWhere('s.isActive = :active', { active: query.isActive ? 1 : 0 });
    }
    const list = await qb.orderBy('s.id', 'DESC').getMany();
    return { list, total: list.length };
  }

  async get(id: number) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('供应商不存在');
    return row;
  }

  async create(dto: CreateSupplierDto) {
    return this.repo.save(
      this.repo.create({
        name: dto.name.trim(),
        alibabaSellerId: dto.alibabaSellerId?.trim() || null,
        contact: dto.contact?.trim() || null,
        rating: dto.rating?.trim() || null,
        paymentTerms: dto.paymentTerms?.trim() || null,
        remark: dto.remark?.trim() || null,
        isActive: dto.isActive ?? true,
      }),
    );
  }

  async update(id: number, dto: UpdateSupplierDto) {
    const row = await this.get(id);
    if (dto.name !== undefined) row.name = dto.name.trim();
    if (dto.alibabaSellerId !== undefined) row.alibabaSellerId = dto.alibabaSellerId?.trim() || null;
    if (dto.contact !== undefined) row.contact = dto.contact?.trim() || null;
    if (dto.rating !== undefined) row.rating = dto.rating?.trim() || null;
    if (dto.paymentTerms !== undefined) row.paymentTerms = dto.paymentTerms?.trim() || null;
    if (dto.remark !== undefined) row.remark = dto.remark?.trim() || null;
    if (dto.isActive !== undefined) row.isActive = dto.isActive;
    return this.repo.save(row);
  }

  async remove(id: number) {
    await this.get(id);
    await this.repo.delete(id);
    return { id };
  }

  // ---------------------------------------------------------------------------
  // 从 1688 采集记录生成候选供应商
  // ---------------------------------------------------------------------------

  /**
   * 从一条采集记录里提取公司名，并给出置信度。
   *
   * 采集数据很脏：seller 字段常全为 null，productData.title 大多数其实是
   * 商品标题（如「收纳盒迷你桌面…」），只有少数是公司名。
   * 仅靠命名规则无法可靠区分，所以分两级：
   *   - high：来自明确的卖家字段（seller.name/companyName/shopName），可信；
   *   - low：来自 title（可能是公司名也可能是商品标题），需用户肉眼确认。
   *
   * 界面上 low 的默认不勾选并明确提示，避免把商品标题当供应商批量导入。
   */
  static extractSellerName(
    productData: Record<string, unknown> | null,
    rowTitle?: string,
  ): { name: string; confidence: 'high' | 'low' } | null {
    const data = productData ?? {};
    const seller = (data.seller ?? {}) as Record<string, unknown>;

    const clean = (raw: unknown): string | null => {
      if (typeof raw !== 'string') return null;
      const name = raw
        .replace(/\s+-\s*阿里巴巴.*$/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (name.length < 4 || name.length > 120) return null;
      if (/^https?:\/\//i.test(name)) return null;
      if (/阿里巴巴|1688/.test(name) && name.length < 10) return null;
      return name;
    };

    // 高置信度：明确的卖家字段
    for (const raw of [seller.name, seller.companyName, seller.shopName]) {
      const name = clean(raw);
      if (name) return { name, confidence: 'high' };
    }
    // 低置信度：title 字段（可能是公司名，也可能是商品标题）
    for (const raw of [data.title, rowTitle]) {
      const name = clean(raw);
      if (name) return { name, confidence: 'low' };
    }
    return null;
  }

  /** 某采集记录对应的卖家 ID（openId），可能为空 */
  private static extractSellerId(productData: Record<string, unknown> | null): string | null {
    const seller = ((productData ?? {}).seller ?? {}) as Record<string, unknown>;
    const id = seller.openId ?? seller.sellerId ?? seller.memberId;
    return typeof id === 'string' && id.trim() ? id.trim() : null;
  }

  /**
   * 候选供应商列表：从采集记录聚合，按公司名去重。
   *
   * 不入库 —— 只返回候选让用户确认。每条带 productCount（采到几件该卖家的货）、
   * sellerId、sampleOfferId、sampleDetailUrl，以及 alreadyExists（主档里是否已有）。
   * 已存在的也返回，方便用户看到「这些已经有过了」。
   */
  async candidatesFromCollected() {
    const rows = await this.collected.find({ order: { collectedAt: 'DESC' } });
    const byName = new Map<
      string,
      {
        name: string;
        alibabaSellerId: string | null;
        confidence: 'high' | 'low';
        productCount: number;
        sampleOfferId: string | null;
        sampleDetailUrl: string | null;
        alreadyExists: boolean;
      }
    >();

    for (const row of rows) {
      const extracted = SupplierService.extractSellerName(row.productData, row.title);
      if (!extracted) continue;
      const { name, confidence } = extracted;
      const sellerId = SupplierService.extractSellerId(row.productData);
      const existing = byName.get(name);
      if (existing) {
        existing.productCount += 1;
        if (!existing.alibabaSellerId && sellerId) existing.alibabaSellerId = sellerId;
        // 同源里只要有一条来自明确卖家字段，就升级为高置信度
        if (confidence === 'high') existing.confidence = 'high';
        continue;
      }
      byName.set(name, {
        name,
        alibabaSellerId: sellerId,
        confidence,
        productCount: 1,
        sampleOfferId: row.offerId ?? null,
        sampleDetailUrl: row.detailUrl || null,
        alreadyExists: false,
      });
    }

    if (!byName.size) return [];

    // 标记已在主档的（按名字精确匹配）
    const existingNames = await this.repo
      .createQueryBuilder('s')
      .select('s.name', 'name')
      .getRawMany<{ name: string }>();
    const existingSet = new Set(existingNames.map((r) => r.name));
    const result = [...byName.values()]
      .map((item) => ({ ...item, alreadyExists: existingSet.has(item.name) }))
      // 还没入库的排前面，已存在的排后面
      .sort((a, b) => {
        // 高置信度（明确卖家字段）优先
        if (a.confidence !== b.confidence) return a.confidence === 'high' ? -1 : 1;
        if (a.alreadyExists !== b.alreadyExists) return a.alreadyExists ? 1 : -1;
        return b.productCount - a.productCount;
      });
    return result;
  }

  /**
   * 批量导入候选供应商。
   *
   * 输入是公司名数组（用户在候选列表里勾选的）。逐个建主档：
   * - 名字已存在 → 跳过（幂等，重复导入不会建重复档案）；
   * - 名字为空/过长 → 跳过；
   * - 返回 created（新建数）、skipped（跳过数）、existing（已存在数）。
   */
  async importCandidates(names: string[]) {
    const result = { created: 0, skipped: 0, existing: 0, createdNames: [] as string[] };
    const existingSet = new Set(
      (await this.repo.createQueryBuilder('s').select('s.name', 'name').getRawMany<{ name: string }>())
        .map((r) => r.name),
    );
    const seen = new Set<string>();

    for (const raw of names) {
      if (typeof raw !== 'string') {
        result.skipped += 1;
        continue;
      }
      const name = raw.trim();
      if (name.length < 4 || name.length > 120 || seen.has(name)) {
        result.skipped += 1;
        continue;
      }
      seen.add(name);
      if (existingSet.has(name)) {
        result.existing += 1;
        continue;
      }
      await this.repo.save(
        this.repo.create({
          name,
          isActive: true,
          remark: '从 1688 采集记录导入',
        }),
      );
      existingSet.add(name);
      result.created += 1;
      result.createdNames.push(name);
    }
    return result;
  }
}
