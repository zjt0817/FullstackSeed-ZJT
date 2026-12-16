import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Supplier } from './entities/supplier.entity';
import { CreateSupplierDto, QuerySupplierDto, UpdateSupplierDto } from './dto/purchase.dto';

@Injectable()
export class SupplierService {
  constructor(
    @InjectRepository(Supplier)
    private readonly repo: Repository<Supplier>,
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
}
