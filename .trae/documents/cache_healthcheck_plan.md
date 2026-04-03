# CodexPool - 缓存与健康检查优化计划

## [x] Task 1: 修复健康检查提示显示 undefined 问题
- **Priority**: P1
- **Depends On**: None
- **Description**:
  - 修复健康检查 API 返回 undefined 账号数量的问题
  - 确保返回正确的账号总数
- **Success Criteria**:
  - 健康检查成功完成后显示正确的账号数量
  - 不会再出现 "undefined accounts" 的提示
- **Test Requirements**:
  - `programmatic` TR-1.1: 调用 /api/actions/health-check 返回的 totalAccounts 字段不为 undefined
  - `human-judgement` TR-1.2: 页面上的健康检查提示显示正确的账号数量
- **Notes**: 检查 healthCheck 函数的返回值处理

## [x] Task 2: 实现新的 localStorage 缓存机制
- **Priority**: P0
- **Depends On**: None
- **Description**:
  - 创建新的缓存工具，支持 localStorage 存储
  - 实现账号数据的分级缓存策略
  - 支持缓存版本控制和清理
- **Success Criteria**:
  - 缓存数据持久化到 localStorage
  - 缓存按账号维度管理，支持不同的缓存时长
- **Test Requirements**:
  - `programmatic` TR-2.1: 页面刷新后能从 localStorage 读取缓存数据
  - `programmatic` TR-2.2: 激活账号缓存 1 分钟有效，非激活账号 5 分钟有效
- **Notes**: 考虑 localStorage 容量限制，实现缓存清理机制

## [x] Task 3: 激活账号时自动刷新状态
- **Priority**: P1
- **Depends On**: Task 2
- **Description**:
  - 在设置账号为 active 时自动触发状态刷新
  - 确保激活的账号立即获取最新状态
- **Success Criteria**:
  - 点击 "Set Active" 后账号状态立即更新
  - 不需要用户手动刷新
- **Test Requirements**:
  - `programmatic` TR-3.1: 调用 setActive 后自动触发数据刷新
  - `human-judgement` TR-3.2: 操作后界面立即显示最新状态
- **Notes**: 保持与现有 handleAccountAction 逻辑的兼容性

## [x] Task 4: 调整账号信息自动刷新策略
- **Priority**: P1
- **Depends On**: Task 2
- **Description**:
  - 移除账号信息的自动刷新（除了添加时）
  - 只在用户点击刷新按钮时获取最新账号信息
- **Success Criteria**:
  - 页面加载时不自动刷新账号信息
  - 只有点击刷新按钮时才触发刷新
- **Test Requirements**:
  - `programmatic` TR-4.1: 页面加载时不发送不必要的账号信息请求
  - `human-judgement` TR-4.2: 点击刷新按钮后显示最新账号信息
- **Notes**: 保留添加账号时的自动刷新逻辑

## [x] Task 5: 优化页面加载时的缓存策略
- **Priority**: P0
- **Depends On**: Task 2
- **Description**:
  - 页面打开时只自动刷新当前使用账号的 token 数据
  - 其他账号数据优先从缓存读取
- **Success Criteria**:
  - 页面加载速度快，优先使用缓存
  - 当前激活账号的数据总是最新的
- **Test Requirements**:
  - `programmatic` TR-5.1: 页面加载时只对激活账号发送刷新请求
  - `programmatic` TR-5.2: 非激活账号使用缓存数据
- **Notes**: 确保缓存失效时能正确回退到 API 请求
