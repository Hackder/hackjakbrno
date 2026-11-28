INSERT INTO %Embedding.Config (Name, Configuration, EmbeddingClass, Description)
  VALUES ('minilm', '{"modelName":"sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2","hfCachePath":"/usr/irissys/hf"}', '%Embedding.SentenceTransformers', 'Multilingual MiniLM, 384 dims')
go
CREATE TABLE Similarity.Item (
  Kind VARCHAR(10) NOT NULL,
  ItemId VARCHAR(64) NOT NULL,
  Screen VARCHAR(200),
  Body VARCHAR(4000),
  Emb EMBEDDING('minilm', 'Body'),
  CONSTRAINT ItemKey UNIQUE (Kind, ItemId)
)
go
