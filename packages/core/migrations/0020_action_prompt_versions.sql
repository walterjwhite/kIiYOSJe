ALTER TABLE `actions` ADD `prompt_versions` text;--> statement-breakpoint
ALTER TABLE `actions` ADD `model_id` text;--> statement-breakpoint
UPDATE `actions` SET
  `prompt_versions` = m.pv,
  `model_id` = m.mid
FROM (
  SELECT
    json_extract(e.payload, '$.actionId') AS aid,
    json_extract(e.payload, '$.promptVersions') AS pv,
    (
      SELECT json_extract(c.value, '$.model')
      FROM json_each(e.payload, '$.ai.calls') c
      WHERE json_extract(c.value, '$.operation') = 'draft' AND json_extract(c.value, '$.ok') = 1
      LIMIT 1
    ) AS mid
  FROM `events` e
  WHERE e.kind = 'signal.processed'
    AND json_valid(e.payload)
    AND json_extract(e.payload, '$.actionId') IS NOT NULL
) AS m
WHERE `actions`.`id` = m.aid;
