# SQLite 迁移计划 - 检查和调整 MySQL 语法

## 概述
项目之前使用 MySQL 数据库，现在已切换到 SQLite 数据库。需要检查并调整所有 MySQL 特有语法，确保项目在 SQLite 环境下正常运行。

## 任务列表

### [x] 任务 1: 检查数据类型定义
- **Priority**: P0
- **Depends On**: None
- **Description**: 检查所有表定义中的数据类型，将 MySQL 特有类型替换为 SQLite 兼容类型
- **Success Criteria**: 所有表定义使用 SQLite 兼容的数据类型
- **Test Requirements**:
  - `programmatic` TR-1.1: 数据库初始化脚本执行成功，无语法错误
  - `programmatic` TR-1.2: 所有表结构正确创建
- **Notes**:
  - ENUM 类型 → TEXT
  - DECIMAL 类型 → REAL
  - BOOLEAN 类型 → INTEGER (0/1)

### [x] 任务 2: 检查 SQL 函数使用
- **Priority**: P0
- **Depends On**: 任务 1
- **Description**: 检查所有 SQL 语句中的函数使用，确保使用 SQLite 兼容的函数
- **Success Criteria**: 所有 SQL 函数调用在 SQLite 中有效
- **Test Requirements**:
  - `programmatic` TR-2.1: 所有数据库操作执行成功，无函数错误
  - `programmatic` TR-2.2: 时间戳和日期函数正常工作
- **Notes**:
  - NOW() → CURRENT_TIMESTAMP
  - 其他 MySQL 特有函数需要替换

### [x] 任务 3: 检查 SQL 语法结构
- **Priority**: P1
- **Depends On**: 任务 1
- **Description**: 检查所有 SQL 语句的语法结构，确保与 SQLite 兼容
- **Success Criteria**: 所有 SQL 语句在 SQLite 中执行成功
- **Test Requirements**:
  - `programmatic` TR-3.1: 所有 SELECT、INSERT、UPDATE、DELETE 语句执行成功
  - `programmatic` TR-3.2: JOIN、LIMIT、ORDER BY 等子句正常工作
- **Notes**:
  - 检查 LIMIT 子句语法
  - 检查 JOIN 语法
  - 检查子查询语法

### [x] 任务 4: 检查约束和索引
- **Priority**: P1
- **Depends On**: 任务 1
- **Description**: 检查所有表的约束和索引定义，确保与 SQLite 兼容
- **Success Criteria**: 所有约束和索引在 SQLite 中正确创建
- **Test Requirements**:
  - `programmatic` TR-4.1: 所有约束和索引创建成功
  - `programmatic` TR-4.2: 约束和索引正常工作
- **Notes**:
  - 检查 FOREIGN KEY 约束
  - 检查 PRIMARY KEY 定义
  - 检查索引创建语句

### [x] 任务 5: 测试完整功能
- **Priority**: P0
- **Depends On**: 任务 1, 2, 3, 4
- **Description**: 测试项目的完整功能，确保在 SQLite 环境下正常运行
- **Success Criteria**: 所有功能正常工作，无数据库相关错误
- **Test Requirements**:
  - `programmatic` TR-5.1: 后端服务器启动成功
  - `programmatic` TR-5.2: 前端能够正常添加、编辑、删除账号
  - `programmatic` TR-5.3: 实时使用监控功能正常
  - `programmatic` TR-5.4: 自动轮换功能正常
- **Notes**:
  - 测试所有 API 端点
  - 测试数据库操作的边界情况
  - 测试错误处理

## 执行步骤

1. 首先检查 `server/init-db.js` 中的表定义
2. 然后检查 `server/index.js` 中的所有 SQL 语句
3. 逐一修复发现的问题
4. 重新初始化数据库
5. 启动服务器并测试功能

## 预期成果
- 项目在 SQLite 环境下完全正常运行
- 所有数据库操作执行成功
- 所有功能正常工作
