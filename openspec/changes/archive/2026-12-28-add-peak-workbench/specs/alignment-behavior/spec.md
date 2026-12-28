## ADDED Requirements

### Requirement: 互相关返回矫正位移
互相关 SHALL 在有充分重叠的有效波形间寻找相关系数最高的位移，返回可直接加到目标横坐标的校正量。空、单点、常量或无有效匹配的 ROI SHALL 跳过偏置写入，保留原值。

#### Scenario: 向右漂移
- **WHEN** 目标峰相对参考峰右移两步，ROI 覆盖两峰
- **THEN** 目标左移两步，重复对齐结果不变

#### Scenario: 平坦 ROI
- **WHEN** 目标信号为常量
- **THEN** 不写入虚假位移或非有限值
