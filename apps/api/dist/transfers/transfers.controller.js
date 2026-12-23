"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TransfersController = void 0;
const common_1 = require("@nestjs/common");
const hmac_util_1 = require("../webhooks/hmac.util");
const transfers_service_1 = require("./transfers.service");
let TransfersController = class TransfersController {
    transfersService;
    constructor(transfersService) {
        this.transfersService = transfersService;
    }
    listAccounts() {
        return this.transfersService.listAccounts();
    }
    getStatement(id) {
        return this.transfersService.getStatement(id);
    }
    getTransfer(id) {
        return this.transfersService.getTransfer(id);
    }
    createTransfer(idempotencyKey, body) {
        if (!idempotencyKey?.trim()) {
            throw new common_1.BadRequestException('Header Idempotency-Key é obrigatório.');
        }
        return this.transfersService.createTransfer({
            idempotencyKey: idempotencyKey.trim(),
            ...body,
        });
    }
    webhookLiquidante(req, timestampHeader, signatureHeader, body) {
        const secret = process.env.WEBHOOK_SECRET ?? 'dev-secret-change-me';
        const isValid = (0, hmac_util_1.verifyHmacSignature)({
            secret,
            timestampHeader,
            signatureHeader,
            rawBody: req.rawBody,
        });
        if (!isValid) {
            throw new common_1.UnauthorizedException('Assinatura HMAC inválida ou expirada.');
        }
        return this.transfersService.handleLiquidanteWebhook(body);
    }
};
exports.TransfersController = TransfersController;
__decorate([
    (0, common_1.Get)('accounts'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], TransfersController.prototype, "listAccounts", null);
__decorate([
    (0, common_1.Get)('accounts/:id/statement'),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TransfersController.prototype, "getStatement", null);
__decorate([
    (0, common_1.Get)('transfers/:id'),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TransfersController.prototype, "getTransfer", null);
__decorate([
    (0, common_1.Post)('transfers'),
    __param(0, (0, common_1.Headers)('idempotency-key')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], TransfersController.prototype, "createTransfer", null);
__decorate([
    (0, common_1.Post)('webhooks/liquidante'),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Headers)('x-timestamp')),
    __param(2, (0, common_1.Headers)('x-signature-256')),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, Object, Object]),
    __metadata("design:returntype", void 0)
], TransfersController.prototype, "webhookLiquidante", null);
exports.TransfersController = TransfersController = __decorate([
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [transfers_service_1.TransfersService])
], TransfersController);
//# sourceMappingURL=transfers.controller.js.map